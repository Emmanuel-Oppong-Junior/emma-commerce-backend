import { HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { badRequest } from './refusals';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { sharp } from './sharp';
import { LoggerService } from './logger.service';
import { MAX_IMAGE_PIXELS } from './image-upload-validation';
import { describeErrorForLog } from './filters/error-classification';
import { isPlaceholderValue } from '../config/env.validation';

export const IMAGE_STORAGE_UNAVAILABLE = 'IMAGE_STORAGE_UNAVAILABLE';

const CLOUDINARY_KEYS = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const;

/** RFC 2606 reserves .invalid, so a stub URL can never resolve to someone's server. */
export const DEV_IMAGE_STUB_BASE_URL = 'https://dev-image-stub.invalid';

/** Outside production, values copied from .env.example (your-api-key, change-me, ...) count as unset. */
export function cloudinaryPlaceholderKeys(config: Pick<ConfigService, 'get'>): string[] {
  if (config.get<string>('NODE_ENV') === 'production') return [];
  return CLOUDINARY_KEYS.filter((key) => {
    const value = config.get<string>(key);
    return Boolean(value) && isPlaceholderValue(value as string);
  });
}

/** Env validation makes the three all-or-none and requires them in production. */
export function cloudinaryConfigured(config: Pick<ConfigService, 'get'>): boolean {
  return (
    CLOUDINARY_KEYS.every((key) => Boolean(config.get<string>(key))) && cloudinaryPlaceholderKeys(config).length === 0
  );
}

/**
 * Uploads to Cloudinary. Without Cloudinary credentials outside production (a developer machine), uploads are checked
 * and resized as usual but not stored: they return a placeholder URL under DEV_IMAGE_STUB_BASE_URL.
 */
@Injectable()
export class CloudinaryService {
  private readonly stub: boolean;

  constructor(
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
  ) {
    this.stub = !cloudinaryConfigured(configService);
    if (this.stub && configService.get<string>('NODE_ENV') === 'production') {
      throw new Error(`Cloudinary is not configured: set ${CLOUDINARY_KEYS.join(', ')}`);
    }
    const placeholders = cloudinaryPlaceholderKeys(configService);
    if (placeholders.length > 0) {
      this.logger.warn(
        `Cloudinary not used: ${placeholders.join(', ')} look(s) like a placeholder; uploads return stub URLs`,
        'CloudinaryService',
      );
    }
    if (this.stub) return;
    cloudinary.config({
      cloud_name: this.configService.getOrThrow<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: this.configService.getOrThrow<string>('CLOUDINARY_API_KEY'),
      api_secret: this.configService.getOrThrow<string>('CLOUDINARY_API_SECRET'),
    });
  }

  /**
   * Resizes the given image to 500×500 and uploads it to the specified Cloudinary folder.
   * @param file - The multipart file to upload.
   * @param folder - The Cloudinary folder path to upload into.
   * @returns The Cloudinary upload result containing the public URL and asset metadata.
   */
  async uploadImage(file: Express.Multer.File, folder: string) {
    let resizedBuffer: Buffer;
    try {
      resizedBuffer = await this.resizeImageBuffer(file.buffer);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error('Error resizing image', reason);
      throw badRequest('IMAGE_UNREADABLE', `File "${file.originalname}" could not be decoded as an image: ${reason}`);
    }

    if (this.stub) {
      const publicId = `${folder}/dev-${randomUUID()}`;
      this.logger.warn(`Image not stored (Cloudinary not configured) | publicId: ${publicId}`, 'CloudinaryService');
      return { public_id: publicId, secure_url: this.urlFor(publicId) };
    }

    return new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream({ folder, resource_type: 'image', allowed_formats: ['jpg', 'png', 'webp'] }, (error, result) => {
          if (error) return reject(this.uploadFailure(error, file.originalname));
          resolve(result);
        })
        .end(resizedBuffer);
    });
  }

  // Cloudinary calls back with a plain { message, name, http_code } object. Only its 400 is about the file; every other
  // failure (credentials, rate limit, outage) is ours, and its message may name the account, so it stays in the log.
  private uploadFailure(error: { http_code?: number }, filename: string): Error {
    const status = error.http_code;
    this.logger.error(
      `Cloudinary upload failed | http_code: ${status ?? 'none'} | ${describeErrorForLog(error)}`,
      undefined,
      'CloudinaryService',
    );
    if (status === HttpStatus.BAD_REQUEST) {
      return badRequest(
        'IMAGE_REFUSED',
        `File "${filename}" was refused by the image storage: upload a JPEG, PNG or WebP image`,
      );
    }
    return new ServiceUnavailableException({
      message: 'Image upload is unavailable, try again later',
      extensions: { reason: IMAGE_STORAGE_UNAVAILABLE },
    });
  }

  /** The HTTPS delivery URL of an uploaded image, built from its public id (no API call). */
  urlFor(publicId: string): string {
    if (this.stub) return `${DEV_IMAGE_STUB_BASE_URL}/${publicId}.png`;
    return cloudinary.url(publicId, { secure: true, resource_type: 'image' });
  }

  private resizeImageBuffer(buffer: Buffer): Promise<Buffer> {
    return sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS })
      .resize(500, 500, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .toBuffer();
  }
}
