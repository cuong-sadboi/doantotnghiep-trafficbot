import { Access } from '../auth/access';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { StreamsService } from './streams.service';

@Controller('streams')
export class StreamsController {
  constructor(private readonly streamsService: StreamsService) {}

  @Access('ingest')
  @Post('ingest')
  ingest(@Body('logText') logText: string) {
    return this.streamsService.ingest(logText);
  }

  @Access('admin')
  @Post('import')
  importLogs(
    @Body('logText') logText: string,
    @Body('sourceKey') sourceKey: string,
  ) {
    return this.streamsService.importBatch(logText, sourceKey);
  }

  @Get('entries')
  getEntries(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('timeframe') timeframe?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const take = limit ? Number(limit) : 200;
    const skip = offset ? Number(offset) : 0;
    return this.streamsService.getEntries(
      take,
      skip,
      timeframe,
      startDate,
      endDate,
    );
  }

  @Get('status')
  getStatus() {
    return this.streamsService.getStatus();
  }

  @Post('config')
  updateConfig(
    @Body()
    body: {
      sourceUrl: string;
      apiToken: string;
      sourceKey?: string;
      ddosEnabled?: boolean;
      ddosThreshold?: number;
      ddosLimitRpm?: number;
      ddosLimitDuration?: number;
    },
  ) {
    return this.streamsService.updateConfig(
      body.sourceUrl,
      body.apiToken,
      body.sourceKey,
      body.ddosEnabled,
      body.ddosThreshold,
      body.ddosLimitRpm,
      body.ddosLimitDuration,
    );
  }

  @Post('sync')
  sync() {
    return this.streamsService.sync();
  }
}
