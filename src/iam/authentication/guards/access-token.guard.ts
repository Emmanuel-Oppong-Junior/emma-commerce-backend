import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import jwtConfig from '../../config/jwt.config';
import { ConfigType } from '@nestjs/config';
import { Request } from 'express';
import { REQUEST_USER_KEY } from '../../iam.constants';
import { UsersService } from '../../../users/users.service';
import { getRequest } from '../../../commons/request-context';
import { staffAccessFor, withPermissionList } from '../../authorization/staff-access';
import { AccessTokenClaims, SessionRevocations } from '../session-revocations';

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(jwtConfig.KEY)
    private readonly jwtConfiguration: ConfigType<typeof jwtConfig>,
    private readonly userService: UsersService,
    private readonly sessionRevocations: SessionRevocations,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = getRequest(context);
    const token = this.extractTokenFromHeader(request);
    if (!token) throw new UnauthorizedException();
    const authenticatedUser = await this.verify(token);
    // Outside the catch below: a Redis failure is a server error, not a bad token.
    if (await this.sessionRevocations.isRevoked(authenticatedUser)) throw new UnauthorizedException();
    try {
      const id = authenticatedUser.sub;
      const found = await this.userService.findWithStaffRole(id);
      if (!found || !found.isActive) throw new UnauthorizedException();
      const { storeMemberships, ...user } = found;
      request[REQUEST_USER_KEY] = user;
      const role = storeMemberships[0]?.role;
      request.access = staffAccessFor(role && withPermissionList(role));
      request.sessionId = authenticatedUser.sid;
    } catch {
      throw new UnauthorizedException();
    }
    return true;
  }

  private async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const claims = await this.jwtService.verifyAsync<AccessTokenClaims>(token, this.jwtConfiguration);
      return {
        sub: claims.sub,
        sid: typeof claims.sid === 'string' ? claims.sid : undefined,
        sgen: typeof claims.sgen === 'number' ? claims.sgen : undefined,
      };
    } catch {
      throw new UnauthorizedException();
    }
  }

  private extractTokenFromHeader(request: Request) {
    const [, token] = request.headers.authorization?.split(' ') ?? [];
    return token;
  }
}
