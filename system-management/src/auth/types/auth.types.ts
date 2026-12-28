import type { Role } from '../access';
import type { UserProvider } from '../../users/entities/user.entity';

export type AuthProvider = UserProvider;

export interface JwtUserPayload {
  sub: string;
}

export type RequestUser = PublicUser;

export interface PublicUser {
  role: Role;
  id: string;
  name: string;
  age: number;
  email: string;
  isActive: boolean;
  provider: AuthProvider;
  avatar?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
