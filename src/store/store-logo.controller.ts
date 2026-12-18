import { Controller, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { badRequest } from '../commons/refusals';
import { Throttle } from '@nestjs/throttler';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { CloudinaryService } from '../commons/cloudinary.service';
import { assertAllowedImage, MAX_IMAGE_FILE_SIZE_BYTES } from '../commons/image-upload-validation';
import { ActiveUser } from '../iam/authentication/decorators/active-user.decorator';
import { Auth } from '../iam/authentication/decorators/auth.decorator';
import { AuthType } from '../iam/authentication/enums/auth-type.enum';
import { RequirePermission } from '../iam/authorization/policy.decorators';
import { StoreService } from './store.service';

const multerOptions = { storage: memoryStorage(), limits: { fileSize: MAX_IMAGE_FILE_SIZE_BYTES } };

export const STORE_LOGO_FOLDER = 'store';

/** The store logo (P10-A.2): a JPEG, PNG or WebP (checked by its bytes, at most 5 MB), replacing the current one. */
@Auth(AuthType.Bearer)
@RequirePermission('store.settings.manage')
@Controller('store')
export class StoreLogoController {
  constructor(
    private readonly cloudinary: CloudinaryService,
    private readonly storeService: StoreService,
  ) {}

  @Throttle({ upload: { limit: 10, ttl: 60000 } })
  @Post('logo')
  @UseInterceptors(FileInterceptor('file', multerOptions))
  async uploadStoreLogo(
    @ActiveUser('id') actorId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ logoUrl: string }> {
    if (!file) throw badRequest('FILE_REQUIRED', 'No file was uploaded (field "file")');
    assertAllowedImage(file.buffer, file.originalname);
    const result = (await this.cloudinary.uploadImage(file, STORE_LOGO_FOLDER)) as Record<string, unknown>;
    const logoUrl = String(result['secure_url']);
    await this.storeService.setLogo(logoUrl, actorId);
    return { logoUrl };
  }
}
