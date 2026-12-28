import { Controller, Get } from '@nestjs/common';
import { Access } from './auth/access';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  @Access('public')
  health() {
    const sha = process.env.RENDER_GIT_COMMIT;
    return {
      status: 'ok',
      revision:
        sha && /^[a-f0-9]{40}$/i.test(sha) ? sha.slice(0, 8) : undefined,
    };
  }

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
