import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { required } from '../config';

@Injectable()
export class Db extends Pool implements OnModuleDestroy {
  constructor() { super({ connectionString: required('DATABASE_URL'), max: 10, statement_timeout: 10000, connectionTimeoutMillis: 5000 }); }
  async onModuleDestroy() { await this.end(); }
}
@Global()
@Module({ providers: [Db], exports: [Db] })
export class DbModule {}
