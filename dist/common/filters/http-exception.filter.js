"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var HttpExceptionFilter_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.HttpExceptionFilter = void 0;
const common_1 = require("@nestjs/common");
let HttpExceptionFilter = HttpExceptionFilter_1 = class HttpExceptionFilter {
    logger = new common_1.Logger(HttpExceptionFilter_1.name);
    catch(exception, host) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        let status = common_1.HttpStatus.INTERNAL_SERVER_ERROR;
        let errorCode = 'INTERNAL_SERVER_ERROR';
        let errorMessage = 'Terjadi kesalahan internal pada server';
        let details = undefined;
        if (exception instanceof common_1.HttpException) {
            status = exception.getStatus();
            const res = exception.getResponse();
            if (typeof res === 'string') {
                errorMessage = res;
            }
            else if (typeof res === 'object' && res !== null) {
                const obj = res;
                errorMessage = obj.message || obj.error || exception.message;
                errorCode = obj.error || this.mapStatusToErrorCode(status);
                if (Array.isArray(obj.message)) {
                    details = obj.message;
                    errorMessage = obj.message[0] || 'Validasi masukan gagal';
                }
            }
        }
        else if (exception instanceof Error) {
            this.logger.error(`[Unhandled Error] ${exception.message}`, exception.stack, request.url);
        }
        const correlationId = request.headers['x-correlation-id'] ||
            request.correlationId;
        const formattedMessage = Array.isArray(errorMessage) ? errorMessage.join(', ') : errorMessage;
        const errorPayload = {
            success: false,
            statusCode: status,
            message: formattedMessage,
            error: {
                code: errorCode,
                message: formattedMessage,
                ...(details ? { details } : {}),
            },
            timestamp: new Date().toISOString(),
            path: request.url,
            ...(correlationId ? { correlationId } : {}),
        };
        response.status(status).json(errorPayload);
    }
    mapStatusToErrorCode(status) {
        switch (status) {
            case common_1.HttpStatus.BAD_REQUEST:
                return 'BAD_REQUEST';
            case common_1.HttpStatus.UNAUTHORIZED:
                return 'UNAUTHORIZED';
            case common_1.HttpStatus.FORBIDDEN:
                return 'FORBIDDEN';
            case common_1.HttpStatus.NOT_FOUND:
                return 'NOT_FOUND';
            case common_1.HttpStatus.CONFLICT:
                return 'CONFLICT';
            case common_1.HttpStatus.UNPROCESSABLE_ENTITY:
                return 'UNPROCESSABLE_ENTITY';
            case common_1.HttpStatus.TOO_MANY_REQUESTS:
                return 'TOO_MANY_REQUESTS';
            default:
                return 'SERVER_ERROR';
        }
    }
};
exports.HttpExceptionFilter = HttpExceptionFilter;
exports.HttpExceptionFilter = HttpExceptionFilter = HttpExceptionFilter_1 = __decorate([
    (0, common_1.Catch)()
], HttpExceptionFilter);
//# sourceMappingURL=http-exception.filter.js.map