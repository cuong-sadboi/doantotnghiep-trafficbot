import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User } from './entities/user.entity';

import { UUID_REGEX, validateUserFields } from './validation';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  async create(createUserDto: CreateUserDto) {
    validateUserFields(createUserDto);

    const created = this.userRepository.create({
      name: createUserDto.name.trim(),
      age: createUserDto.age ?? 0,
      email: createUserDto.email.trim().toLowerCase(),
      isActive: createUserDto.isActive ?? true,
    });

    return this.userRepository.save(created);
  }

  async findAll() {
    return this.userRepository.find({
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: string) {
    this.assertUuid(id);

    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    this.assertUuid(id);
    validateUserFields(updateUserDto, true);
    const fields = Object.keys(updateUserDto);
    if (
      !fields.length ||
      fields.some(
        (field) => !['name', 'age', 'email', 'isActive'].includes(field),
      )
    ) {
      throw new BadRequestException('Invalid fields for update');
    }
    const payload: UpdateUserDto = { ...updateUserDto };
    if (payload.name) {
      payload.name = payload.name.trim();
    }
    if (payload.email) {
      payload.email = payload.email.trim().toLowerCase();
    }

    const existing = await this.userRepository.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    return this.userRepository.save({ ...existing, ...payload });
  }

  async remove(id: string) {
    this.assertUuid(id);

    const deleted = await this.userRepository.delete({ id });
    if (!deleted.affected) {
      throw new NotFoundException('User not found');
    }

    return {
      deleted: true,
      id,
    };
  }

  private assertUuid(id: string) {
    if (!UUID_REGEX.test(id)) {
      throw new BadRequestException('Invalid user id');
    }
  }
}
