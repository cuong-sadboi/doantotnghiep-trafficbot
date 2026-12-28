import { Access } from '../auth/access';
import { Controller, Post, Body, Get } from '@nestjs/common';
import { AiService, PredictDto } from './ai.service';

@Access('viewer')
@Controller('ai')
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Post('predict')
  predict(@Body() data: PredictDto) {
    return this.aiService.predict(data);
  }

  @Post('analyze-logs')
  analyzeLogs(@Body('logText') logText: string) {
    return this.aiService.analyzeRawLogs(logText);
  }

  @Get('model-info')
  getModelInfo() {
    return this.aiService.getModelInfo();
  }
}
