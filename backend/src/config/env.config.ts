import { ConfigModule } from '@nestjs/config';

export const envConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  envFilePath: ['.env', '../.env'],
  ignoreEnvFile: process.env.NODE_ENV === 'test',
});
