import { Controller, Get, Module, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, AuthModule } from '../auth/auth.module';
import { Db } from '../db/db.module';
@ApiTags('Data') @ApiBearerAuth() @UseGuards(ApiKeyGuard)
@Controller('v1/data')
class DataController {
  constructor(private readonly db:Db){}
  @Get('whiskys/scotland') async scotland(){
    const {rows}=await this.db.query("SELECT id,name,region,country,source_url FROM whiskys WHERE country='Scotland' ORDER BY name,id LIMIT 100");
    return {items:rows,limit:100,dataset:rows.length?'curated-v1':'not-populated'};
  }
}
@Module({imports:[AuthModule],controllers:[DataController]})
export class DataModule{}
