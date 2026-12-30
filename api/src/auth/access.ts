import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

export const ACCESS = 'access';
export type Access = 'public' | 'member' | 'admin';

const allow = (access: Access, summary: string, description: string) =>
  applyDecorators(SetMetadata(ACCESS, access), ApiOperation({ summary, description }));

/** Every endpoint carries exactly one of these, or the server does not start. */
export const Public = (summary: string) => allow('public', summary, 'Open to anyone.');
export const Member = (summary: string) => allow('member', summary, 'Needs a signed-in device.');
export const Admin = (summary: string) => allow('admin', summary, 'Needs an admin.');

export const Section = (name: string) => ApiTags(name);
