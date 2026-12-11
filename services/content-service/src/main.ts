import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './configure-app';

async function bootstrap() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
        bodyParser: false,
    });
    configureApp(app);
    app.enableShutdownHooks();

    const port = Number(process.env.CONTENT_PORT ?? process.env.PORT ?? 3001);

    await app.listen(port, '0.0.0.0');
    console.log(`Content Service running on port ${port}`);
}

bootstrap().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
