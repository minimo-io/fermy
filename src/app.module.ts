import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { GenerationModule } from './generation/generation.module';
import { DecisionModule } from './decision/decision.module';
import { DataModule } from './data/data.module';
import { WebModule } from './web/web.module';
@Module({imports:[DbModule,AuthModule,GenerationModule,DecisionModule,DataModule,WebModule]})
export class AppModule {}
