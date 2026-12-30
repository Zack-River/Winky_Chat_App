import { Global, Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { AccessGuard } from './access.guard.js';
import { AuditService } from './audit.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { Limits } from './limits.js';
import { PasskeyService } from './passkey.service.js';
import { SessionService } from './session.service.js';
import { TwoStepService } from './two-step.service.js';

const shared = [SessionService, TwoStepService, PasskeyService, AuditService, Limits];

@Global()
@Module({
  imports: [DiscoveryModule],
  controllers: [AuthController],
  providers: [AuthService, ...shared, { provide: APP_GUARD, useClass: AccessGuard }],
  exports: shared,
})
export class AuthModule {}
