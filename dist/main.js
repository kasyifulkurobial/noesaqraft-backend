"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const core_1 = require("@nestjs/core");
const common_1 = require("@nestjs/common");
const cookieParser = require("cookie-parser");
const helmet_1 = require("helmet");
const app_module_1 = require("./app.module");
const http_exception_filter_1 = require("./common/filters/http-exception.filter");
const correlation_id_interceptor_1 = require("./common/interceptors/correlation-id.interceptor");
const logging_interceptor_1 = require("./common/interceptors/logging.interceptor");
async function bootstrap() {
    const logger = new common_1.Logger('NusaERP-Bootstrap');
    const app = await core_1.NestFactory.create(app_module_1.AppModule);
    const expressApp = app.getHttpAdapter().getInstance();
    expressApp.set('trust proxy', 1);
    app.enableShutdownHooks();
    const prefix = process.env.API_PREFIX || 'api/v1';
    app.setGlobalPrefix(prefix);
    app.use((0, helmet_1.default)({
        contentSecurityPolicy: false,
        crossOriginEmbedderPolicy: false,
    }));
    app.use(cookieParser());
    app.useBodyParser('raw', { type: ['image/png', 'image/jpeg'], limit: '1mb' });
    const allowedOriginsEnv = process.env.ALLOWED_ORIGINS;
    const configuredOrigins = allowedOriginsEnv
        ? allowedOriginsEnv.split(',').map((o) => o.trim())
        : [];
    const isOriginAllowed = (origin) => {
        if (!origin)
            return true;
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            return true;
        }
        return configuredOrigins.includes(origin);
    };
    app.enableCors({
        origin: (origin, callback) => {
            if (isOriginAllowed(origin)) {
                callback(null, true);
            }
            else {
                logger.warn(`[Security] CORS access rejected for origin: ${origin}`);
                callback(new Error('Origin tidak diizinkan oleh kebijakan CORS'), false);
            }
        },
        credentials: true,
        methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
        allowedHeaders: 'Content-Type,Accept,Authorization,X-Requested-With,X-Correlation-Id',
        exposedHeaders: 'X-Correlation-Id',
    });
    app.useGlobalFilters(new http_exception_filter_1.HttpExceptionFilter());
    app.useGlobalInterceptors(new correlation_id_interceptor_1.CorrelationIdInterceptor(), new logging_interceptor_1.LoggingInterceptor());
    app.useGlobalPipes(new common_1.ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
    }));
    const port = process.env.PORT || 4000;
    await app.listen(port);
    logger.log(`====================================================`);
    logger.log(`Nusa ERP Core API is running on: http://localhost:${port}/${prefix}`);
    logger.log(`Health check: http://localhost:${port}/${prefix}/health`);
    logger.log(`====================================================`);
}
bootstrap();
//# sourceMappingURL=main.js.map