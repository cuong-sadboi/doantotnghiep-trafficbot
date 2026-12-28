import { Reflector } from '@nestjs/core';

export type Role = 'viewer' | 'admin';
// Unannotated handlers always require an active administrator.
export const Access = Reflector.createDecorator<
  Role | 'public' | 'firewall-check' | 'ingest'
>();
