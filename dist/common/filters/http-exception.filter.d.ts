import { ExceptionFilter, ArgumentsHost } from '@nestjs/common';
export interface StandardApiError {
    success: false;
    statusCode: number;
    error: {
        code: string;
        message: string;
        details?: any;
    };
    timestamp: string;
    path: string;
    correlationId?: string;
}
export declare class HttpExceptionFilter implements ExceptionFilter {
    private readonly logger;
    catch(exception: unknown, host: ArgumentsHost): void;
    private mapStatusToErrorCode;
}
