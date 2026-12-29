import { Controller, Get, Optional } from '@nestjs/common';
import { HealthCheck, HealthCheckService, HealthIndicatorFunction, PrismaHealthIndicator } from '@nestjs/terminus';
import { PrismaService } from '../prisma/prisma.service';
import { Auth } from '../iam/authentication/decorators/auth.decorator';
import { AuthType } from '../iam/authentication/enums/auth-type.enum';
import { RedisHealthIndicator } from './indicators/redis.health-indicator';
import { CloudinaryHealthIndicator } from './indicators/cloudinary.health-indicator';

@Auth(AuthType.None)
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly cloudinaryHealth: CloudinaryHealthIndicator,
    // Absent with STATE_BACKEND=database (HealthModule): the process has no Redis to check.
    @Optional() private readonly redisHealth?: RedisHealthIndicator,
  ) {}

  // Full dependency report for dashboards and alerts. Cloudinary is checked here only: an image-CDN
  // outage must not take replicas out of rotation via /health/ready.
  @Get()
  @HealthCheck()
  check() {
    return this.health.check([...this.readinessChecks(), () => this.cloudinaryHealth.isHealthy('cloudinary')]);
  }

  @Get('live')
  liveness() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Get('ready')
  @HealthCheck()
  readiness() {
    return this.health.check(this.readinessChecks());
  }

  private readinessChecks(): HealthIndicatorFunction[] {
    const database = () => this.prismaHealth.pingCheck('database', this.prisma);
    const redis = this.redisHealth;
    return redis ? [database, () => redis.isHealthy('redis')] : [database];
  }
}
