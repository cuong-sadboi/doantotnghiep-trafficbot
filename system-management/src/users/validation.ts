import { BadRequestException } from '@nestjs/common';
import type { CreateUserDto } from './dto/create-user.dto';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validateEmail(email: unknown): void {
  if (
    typeof email !== 'string' ||
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw new BadRequestException('Invalid email');
  }
}

export function validateUserFields(
  dto: Partial<CreateUserDto>,
  partial = false,
): void {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
    throw new BadRequestException('Invalid user data');
  }
  if (!partial || dto.name !== undefined) {
    if (
      typeof dto.name !== 'string' ||
      !dto.name.trim() ||
      dto.name.trim().length > 100
    ) {
      throw new BadRequestException('Name must be 1 to 100 characters');
    }
  }
  if (!partial || dto.email !== undefined) validateEmail(dto.email);
  if (
    dto.age !== undefined &&
    (!Number.isInteger(dto.age) || dto.age < 0 || dto.age > 130)
  ) {
    throw new BadRequestException('Age must be an integer from 0 to 130');
  }
  if (dto.isActive !== undefined && typeof dto.isActive !== 'boolean') {
    throw new BadRequestException('isActive must be a boolean');
  }
}
