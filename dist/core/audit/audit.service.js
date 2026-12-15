"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var AuditService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuditService = void 0;
exports.providedFields = providedFields;
exports.changesOf = changesOf;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../prisma/prisma.service");
const SENSITIVE_KEYS = new Set([
    'password',
    'passwordhash',
    'token',
    'tokenhash',
    'secret',
    'credential',
    'refreshtoken',
]);
const SENSITIVE_PATTERN = /password|passwd|token|secret|credential|api[-_]?key|private[-_]?key/i;
let AuditService = AuditService_1 = class AuditService {
    prisma;
    logger = new common_1.Logger(AuditService_1.name);
    constructor(prisma) {
        this.prisma = prisma;
    }
    sanitizePayload(data) {
        if (!data || typeof data !== 'object')
            return data;
        if (Array.isArray(data))
            return data.map((item) => this.sanitizePayload(item));
        const cleaned = {};
        for (const [key, value] of Object.entries(data)) {
            if (SENSITIVE_KEYS.has(key.toLowerCase()) || SENSITIVE_PATTERN.test(key)) {
                cleaned[key] = '[REDACTED]';
            }
            else if (typeof value === 'object' && value !== null) {
                cleaned[key] = this.sanitizePayload(value);
            }
            else {
                cleaned[key] = value;
            }
        }
        return cleaned;
    }
    async logIn(tx, event) {
        await tx.auditLog.create({
            data: {
                tenantId: event.tenantId,
                companyId: event.companyId || null,
                userId: event.userId || null,
                action: event.action,
                entity: event.entity,
                entityId: event.entityId || null,
                payload: event.payload ? this.sanitizePayload(event.payload) : undefined,
                ipAddress: event.ipAddress || null,
                userAgent: event.userAgent ? event.userAgent.slice(0, 500) : null,
            },
        });
    }
    async log(event) {
        try {
            const sanitizedPayload = event.payload ? this.sanitizePayload(event.payload) : undefined;
            await this.prisma.auditLog.create({
                data: {
                    tenantId: event.tenantId,
                    companyId: event.companyId || null,
                    userId: event.userId || null,
                    action: event.action,
                    entity: event.entity,
                    entityId: event.entityId || null,
                    payload: sanitizedPayload,
                    ipAddress: event.ipAddress || null,
                    userAgent: event.userAgent ? event.userAgent.slice(0, 500) : null,
                },
            });
        }
        catch (err) {
            this.logger.error(`Failed to record audit log: ${err.message}`, err.stack);
        }
    }
};
exports.AuditService = AuditService;
exports.AuditService = AuditService = AuditService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], AuditService);
function providedFields(dto) {
    return Object.entries(dto).filter(([, v]) => v !== undefined).map(([k]) => k);
}
function changesOf(before, after, keys) {
    const text = (v) => (v === undefined || v === null ? null : v instanceof Date ? v.toISOString() : String(v));
    const out = { before: {}, after: {} };
    for (const k of keys) {
        if (after[k] === undefined)
            continue;
        if (text(before[k]) === text(after[k]))
            continue;
        out.before[k] = text(before[k]);
        out.after[k] = text(after[k]);
    }
    return out;
}
//# sourceMappingURL=audit.service.js.map