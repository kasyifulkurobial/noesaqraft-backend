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
var LicensingService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.LicensingService = exports.USAGE_LABELS = exports.ENTERPRISE_MODULES = void 0;
exports.licenseHttpError = licenseHttpError;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const node_crypto_1 = require("node:crypto");
const core_manifest_1 = require("@nusa-erp/core-manifest");
const prisma_service_1 = require("../prisma/prisma.service");
const audit_service_1 = require("../audit/audit.service");
const manifests_1 = require("../modules/manifests");
const license_verifier_1 = require("./license-verifier");
const license_state_1 = require("./license-state");
const trusted_keys_1 = require("./trusted-keys");
const DEPLOYMENT_ROW = 'primary';
const SNAPSHOT_TTL_MS = 30_000;
const HIGH_WATER_PERSIST_MS = 60_000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60_000;
const CONFLICT_CODES = ['LICENSE_STALE', 'LICENSE_ALREADY_ACTIVE', 'LICENSE_ID_MISMATCH', 'LICENSE_RENEWAL_NOT_LATER', 'LICENSE_NOTHING_TO_RENEW'];
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
exports.ENTERPRISE_MODULES = manifests_1.BUNDLED_MANIFESTS.filter((m) => m.edition === 'enterprise');
const ENTERPRISE_MODULE_IDS = new Set(exports.ENTERPRISE_MODULES.map((m) => m.id));
if (ENTERPRISE_MODULE_IDS.size !== core_manifest_1.LICENSABLE_MODULES.length || core_manifest_1.LICENSABLE_MODULES.some((id) => !ENTERPRISE_MODULE_IDS.has(id))) {
    throw new Error(`LICENSABLE_MODULES (${core_manifest_1.LICENSABLE_MODULES.join(', ')}) tidak sama dengan manifest edisi enterprise (${[...ENTERPRISE_MODULE_IDS].join(', ')}).`);
}
exports.USAGE_LABELS = { maxActiveUsers: 'Active users', maxCompanies: 'Active companies' };
function grantsOf(payload) {
    const modules = payload.entitlements.modules.filter((m) => ENTERPRISE_MODULE_IDS.has(m));
    const features = payload.entitlements.features.filter((f) => core_manifest_1.LICENSED_FEATURE_CATALOG.some((c) => c.key === f && modules.includes(c.moduleId)));
    const unrecognized = [
        ...payload.entitlements.modules.filter((m) => !modules.includes(m)),
        ...payload.entitlements.features.filter((f) => !features.includes(f)),
    ];
    return { modules, features, unrecognized };
}
function generateDeploymentId() {
    const bytes = (0, node_crypto_1.randomBytes)(15);
    let bits = 0;
    let value = 0;
    let out = '';
    for (const b of bytes) {
        value = (value << 8) | b;
        bits += 8;
        while (bits >= 5) {
            out += CROCKFORD[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    return `NUSA-${out.match(/.{6}/g).join('-')}`;
}
function licenseHttpError(e) {
    const body = { message: e.details?.length ? e.details : e.message, error: e.code };
    return CONFLICT_CODES.includes(e.code) ? new common_1.ConflictException(body) : new common_1.UnprocessableEntityException(body);
}
let LicensingService = LicensingService_1 = class LicensingService {
    prisma;
    audit;
    logger = new common_1.Logger(LicensingService_1.name);
    registry;
    snapshot = null;
    highWater = 0;
    persistedHighWater = 0;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async onModuleInit() {
        this.registry = (0, trusted_keys_1.loadTrustRegistry)();
        const snap = await this.load();
        const ev = this.evaluate(snap);
        this.logger.log(`Deployment ${snap.deploymentId}: edisi ${ev.edition}, status lisensi ${ev.state}.`);
    }
    invalidate() {
        this.snapshot = null;
    }
    async ensureDeployment() {
        const existing = await this.prisma.deployment.findUnique({ where: { id: DEPLOYMENT_ROW } });
        if (existing)
            return existing;
        try {
            const created = await this.prisma.deployment.create({ data: { id: DEPLOYMENT_ROW, deploymentId: generateDeploymentId() } });
            this.logger.log(`Identitas deployment baru dibuat: ${created.deploymentId}`);
            return created;
        }
        catch (e) {
            if (e instanceof client_1.Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                return this.prisma.deployment.findUniqueOrThrow({ where: { id: DEPLOYMENT_ROW } });
            }
            throw e;
        }
    }
    async load() {
        const dep = await this.ensureDeployment();
        const highWater = dep.clockHighWaterAt?.getTime() ?? 0;
        this.persistedHighWater = Math.max(this.persistedHighWater, highWater);
        this.highWater = Math.max(this.highWater, highWater);
        let stored = null;
        if (dep.activeLicenseActivationId) {
            const row = await this.prisma.licenseActivation.findUnique({
                where: { id: dep.activeLicenseActivationId },
                include: { activatedBy: { select: { fullName: true } } },
            });
            if (row) {
                stored = { activationId: row.id, activatedAt: row.activatedAt, activatedBy: row.activatedBy?.fullName ?? null, verified: null, problem: null };
                const prev = this.snapshot?.stored;
                if (prev?.activationId === row.id && prev.verified?.artifactHash === row.artifactHash && prev.verified.artifact === row.artifact) {
                    stored.verified = prev.verified;
                }
                else {
                    try {
                        const verified = (0, license_verifier_1.verifyLicenseArtifact)(row.artifact, this.registry);
                        (0, license_verifier_1.assertDeployment)(verified.payload, dep.deploymentId);
                        stored.verified = verified;
                    }
                    catch (e) {
                        if (!(e instanceof license_verifier_1.LicenseVerificationError))
                            throw e;
                        stored.problem = { code: e.code, message: e.message };
                        this.logger.warn(`Lisensi tersimpan ditolak (${e.code}): ${e.message}`);
                    }
                }
            }
        }
        this.snapshot = { deploymentId: dep.deploymentId, deploymentCreatedAt: dep.createdAt, stored, loadedAt: Date.now() };
        return this.snapshot;
    }
    async current() {
        if (this.snapshot && Date.now() - this.snapshot.loadedAt < SNAPSHOT_TTL_MS)
            return this.snapshot;
        return this.load();
    }
    clock() {
        const system = Date.now();
        const rollback = system < this.highWater - CLOCK_ROLLBACK_TOLERANCE_MS;
        this.highWater = Math.max(this.highWater, system);
        if (this.highWater - this.persistedHighWater >= HIGH_WATER_PERSIST_MS) {
            const value = this.highWater;
            this.persistedHighWater = value;
            const at = new Date(value);
            this.prisma.deployment
                .updateMany({ where: { id: DEPLOYMENT_ROW, OR: [{ clockHighWaterAt: null }, { clockHighWaterAt: { lt: at } }] }, data: { clockHighWaterAt: at } })
                .catch((e) => this.logger.warn(`Gagal menyimpan penanda waktu lisensi: ${e.message}`));
        }
        if (rollback)
            this.logger.warn('Jam sistem mundur dibandingkan waktu tertinggi yang pernah tercatat; masa berlaku lisensi dihitung dari waktu tertinggi.');
        return { now: this.highWater, rollback };
    }
    evaluate(snap) {
        const { now, rollback } = this.clock();
        const base = {
            deploymentId: snap.deploymentId,
            state: 'COMMUNITY',
            edition: 'COMMUNITY',
            entitled: false,
            modules: new Set(),
            features: new Set(),
            limits: { maxActiveUsers: null, maxCompanies: null },
            stored: snap.stored,
            payload: null,
            graceEndsAt: null,
            daysRemaining: null,
            graceDaysRemaining: null,
            unrecognized: [],
            clockRollback: rollback,
            now,
        };
        if (!snap.stored)
            return base;
        const verified = snap.stored.verified;
        if (!verified)
            return { ...base, state: snap.stored.problem?.code === 'LICENSE_REVOKED' ? 'REVOKED' : 'INVALID' };
        const payload = verified.payload;
        const t = (0, license_state_1.resolveTimeline)(payload, now);
        const entitled = core_manifest_1.LICENSE_ENTITLED_STATES.includes(t.state);
        const { modules, features, unrecognized } = grantsOf(payload);
        return {
            ...base,
            state: t.state,
            edition: entitled ? 'ENTERPRISE' : 'COMMUNITY',
            entitled,
            modules: new Set(entitled ? modules : []),
            features: new Set(entitled ? features : []),
            limits: entitled
                ? { maxActiveUsers: payload.usageLimits.maxActiveUsers ?? null, maxCompanies: payload.usageLimits.maxCompanies ?? null }
                : base.limits,
            payload,
            graceEndsAt: t.graceEndsAt,
            daysRemaining: t.daysRemaining,
            graceDaysRemaining: t.graceDaysRemaining,
            unrecognized,
        };
    }
    async evaluation() {
        return this.evaluate(await this.current());
    }
    async entitlements() {
        const ev = await this.evaluation();
        return { edition: ev.edition, state: ev.state, modules: [...ev.modules], features: [...ev.features] };
    }
    details(payload) {
        return {
            licenseId: payload.licenseId,
            licensedOrganization: payload.licensedOrganization,
            edition: payload.edition,
            deploymentId: payload.deploymentId,
            keyId: payload.keyId,
            issuedAt: payload.issuedAt,
            validFrom: payload.validFrom,
            expiresAt: payload.expiresAt,
            gracePeriodDays: payload.gracePeriodDays,
            graceEndsAt: new Date(Date.parse(payload.expiresAt) + payload.gracePeriodDays * 86_400_000).toISOString(),
            modules: payload.entitlements.modules,
            features: payload.entitlements.features,
            unrecognized: grantsOf(payload).unrecognized,
            usageLimits: payload.usageLimits,
        };
    }
    async counts() {
        const [maxActiveUsers, maxCompanies] = await Promise.all([
            this.prisma.user.count({ where: { isActive: true } }),
            this.prisma.company.count({ where: { isActive: true } }),
        ]);
        return { maxActiveUsers, maxCompanies };
    }
    countUsage(tx, key) {
        return key === 'maxActiveUsers' ? tx.user.count({ where: { isActive: true } }) : tx.company.count({ where: { isActive: true } });
    }
    async status(tenantId) {
        const ev = await this.evaluation();
        const [counts, installs] = await Promise.all([
            this.counts(),
            this.prisma.moduleInstallation.findMany({ where: { tenantId, moduleId: { in: exports.ENTERPRISE_MODULES.map((m) => m.id) }, status: 'INSTALLED' }, select: { moduleId: true } }),
        ]);
        const installed = new Set(installs.map((i) => i.moduleId));
        const warnings = [];
        const fmt = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
        if (ev.payload) {
            const expires = Date.parse(ev.payload.expiresAt);
            if (ev.state === 'EXPIRING')
                warnings.push({ code: 'EXPIRING', message: `The license expires on ${fmt(expires)} (${ev.daysRemaining} days left). Contact the license issuer to renew.` });
            if (ev.state === 'GRACE_PERIOD') {
                warnings.push({ code: 'GRACE_PERIOD', message: `The license has expired. Enterprise features stay available during the grace period until ${fmt(ev.graceEndsAt)} (${ev.graceDaysRemaining} days left).` });
            }
            if (ev.state === 'EXPIRED')
                warnings.push({ code: 'EXPIRED', message: 'The Enterprise license has expired. The installation runs as Community; Enterprise module data is kept and can be used again once the license is renewed.' });
            if (ev.state === 'INVALID')
                warnings.push({ code: 'INVALID', message: `The license is not valid until ${fmt(Date.parse(ev.payload.validFrom))}.` });
            if (ev.unrecognized.length)
                warnings.push({ code: 'UNRECOGNIZED_ENTITLEMENTS', message: `These entitlements are not recognized by this version and do not apply: ${ev.unrecognized.join(', ')}.` });
        }
        else if (ev.stored?.problem) {
            warnings.push({ code: ev.state === 'REVOKED' ? 'REVOKED' : 'INVALID', message: `${ev.stored.problem.message} The installation runs as Community.` });
        }
        for (const key of Object.keys(exports.USAGE_LABELS)) {
            const limit = ev.limits[key];
            if (limit !== null && counts[key] > limit) {
                warnings.push({ code: 'OVER_LIMIT', message: `${exports.USAGE_LABELS[key]}: ${counts[key]} of the ${limit} limit. Data is kept; adding more is blocked until the count is below the limit.` });
            }
        }
        if (ev.clockRollback)
            warnings.push({ code: 'CLOCK_ROLLBACK', message: 'The server clock is behind the latest time ever recorded. Check the server time synchronization (NTP).' });
        return {
            edition: ev.edition,
            state: ev.state,
            deploymentId: ev.deploymentId,
            license: ev.payload && ev.stored
                ? { ...this.details(ev.payload), activatedAt: ev.stored.activatedAt.toISOString(), activatedBy: ev.stored.activatedBy }
                : null,
            problem: ev.stored?.problem ?? null,
            daysRemaining: ev.daysRemaining,
            graceDaysRemaining: ev.graceDaysRemaining,
            enterpriseModules: exports.ENTERPRISE_MODULES.map((m) => ({ id: m.id, name: m.name, entitled: ev.modules.has(m.id), installed: installed.has(m.id) })),
            enterpriseFeatures: core_manifest_1.LICENSED_FEATURE_CATALOG.map((f) => ({ ...f, entitled: ev.features.has(f.key) })),
            warnings,
            checkedAt: new Date(ev.now).toISOString(),
        };
    }
    async usage() {
        const [ev, counts] = await Promise.all([this.evaluation(), this.counts()]);
        return {
            scope: 'DEPLOYMENT',
            limitsApply: ev.entitled,
            items: Object.keys(exports.USAGE_LABELS).map((key) => {
                const limit = ev.limits[key];
                return {
                    key,
                    label: exports.USAGE_LABELS[key],
                    used: counts[key],
                    limit,
                    remaining: limit === null ? null : Math.max(0, limit - counts[key]),
                    overLimit: limit !== null && counts[key] > limit,
                };
            }),
        };
    }
    async deployment(tenantId) {
        const [snap, ev, counts, tenant] = await Promise.all([
            this.current(),
            this.evaluation(),
            this.counts(),
            this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
        ]);
        const request = [
            'NUSA ERP - LICENSE ACTIVATION REQUEST',
            `Deployment ID: ${snap.deploymentId}`,
            `Organization: ${tenant?.name ?? '-'}`,
            `Created: ${new Date().toISOString()}`,
            `Active users: ${counts.maxActiveUsers}`,
            `Active companies: ${counts.maxCompanies}`,
            `Current license: ${ev.payload ? `${ev.payload.licenseId} (expires ${ev.payload.expiresAt})` : '-'}`,
        ].join('\n');
        return { deploymentId: snap.deploymentId, createdAt: snap.deploymentCreatedAt.toISOString(), activationRequest: request };
    }
    async history(tenantId, page, pageSize, action) {
        const where = { tenantId, action: action ? action : { startsWith: 'LICENSE_' } };
        const [rows, total] = await Promise.all([
            this.prisma.auditLog.findMany({
                where,
                orderBy: { timestamp: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
                include: { user: { select: { fullName: true } } },
            }),
            this.prisma.auditLog.count({ where }),
        ]);
        return {
            items: rows.map((r) => {
                const p = (r.payload ?? {});
                return {
                    id: r.id,
                    action: r.action,
                    timestamp: r.timestamp.toISOString(),
                    actorName: r.user?.fullName ?? null,
                    licenseId: typeof p.licenseId === 'string' ? p.licenseId : null,
                    summary: typeof p.summary === 'string' ? p.summary : '',
                };
            }),
            total,
            page,
            pageSize,
        };
    }
    assertInstallable(payload, deploymentId, now) {
        (0, license_verifier_1.assertDeployment)(payload, deploymentId);
        (0, license_verifier_1.assertUsableNow)(payload, now);
    }
    decide(next, current, requested) {
        if (!current) {
            if (requested === 'renew')
                throw new license_verifier_1.LicenseVerificationError('LICENSE_NOTHING_TO_RENEW', 'There is no valid active license to renew. Use activation.');
            return 'ACTIVATE';
        }
        const cur = current.payload;
        const nxt = next.payload;
        if (next.artifactHash === current.artifactHash)
            throw new license_verifier_1.LicenseVerificationError('LICENSE_ALREADY_ACTIVE', 'This license is already installed.');
        if (Date.parse(nxt.issuedAt) <= Date.parse(cur.issuedAt)) {
            throw new license_verifier_1.LicenseVerificationError('LICENSE_STALE', `This license was issued ${nxt.issuedAt}, not later than the installed license (${cur.issuedAt}). An older license cannot replace a newer one.`);
        }
        const sameId = nxt.licenseId === cur.licenseId;
        const extends_ = Date.parse(nxt.expiresAt) > Date.parse(cur.expiresAt);
        if (requested === 'renew') {
            if (!sameId)
                throw new license_verifier_1.LicenseVerificationError('LICENSE_ID_MISMATCH', `A renewal must be for license ${cur.licenseId}, not ${nxt.licenseId}. Use activation to replace the license.`);
            if (!extends_)
                throw new license_verifier_1.LicenseVerificationError('LICENSE_RENEWAL_NOT_LATER', `A renewal must expire after ${cur.expiresAt}.`);
        }
        return sameId && extends_ ? 'RENEW' : 'REPLACE';
    }
    async verify(input) {
        const snap = await this.current();
        const { now } = this.clock();
        let verified = null;
        try {
            verified = (0, license_verifier_1.verifyLicenseArtifact)(input, this.registry);
            this.assertInstallable(verified.payload, snap.deploymentId, now);
            const mode = this.decide(verified, snap.stored?.verified ?? null, 'activate');
            return { valid: true, mode, license: this.details(verified.payload), error: null };
        }
        catch (e) {
            if (!(e instanceof license_verifier_1.LicenseVerificationError))
                throw e;
            return {
                valid: false,
                mode: null,
                license: verified ? this.details(verified.payload) : null,
                error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
            };
        }
    }
    async install(actor, input, requested) {
        const snap = await this.current();
        const { now } = this.clock();
        let mode;
        let payload;
        try {
            const next = (0, license_verifier_1.verifyLicenseArtifact)(input, this.registry);
            this.assertInstallable(next.payload, snap.deploymentId, now);
            payload = next.payload;
            mode = await this.prisma.$transaction(async (tx) => {
                const locked = await tx.$queryRaw `SELECT "activeLicenseActivationId" AS active FROM core_deployment WHERE id = ${DEPLOYMENT_ROW} FOR UPDATE`;
                const activeId = locked[0]?.active ?? null;
                const currentRow = activeId ? await tx.licenseActivation.findUnique({ where: { id: activeId } }) : null;
                let current = null;
                if (currentRow) {
                    try {
                        current = (0, license_verifier_1.verifyLicenseArtifact)(currentRow.artifact, this.registry);
                        (0, license_verifier_1.assertDeployment)(current.payload, snap.deploymentId);
                    }
                    catch (e) {
                        if (!(e instanceof license_verifier_1.LicenseVerificationError))
                            throw e;
                        current = null;
                    }
                }
                const decided = this.decide(next, current, requested);
                const row = await tx.licenseActivation.create({
                    data: {
                        deploymentId: payload.deploymentId,
                        licenseId: payload.licenseId,
                        edition: payload.edition,
                        keyId: payload.keyId,
                        licensedOrganization: payload.licensedOrganization,
                        artifact: next.artifact,
                        artifactHash: next.artifactHash,
                        issuedAt: new Date(payload.issuedAt),
                        validFrom: new Date(payload.validFrom),
                        expiresAt: new Date(payload.expiresAt),
                        gracePeriodDays: payload.gracePeriodDays,
                        mode: decided,
                        activatedById: actor.userId,
                        tenantId: actor.tenantId,
                    },
                });
                if (currentRow)
                    await tx.licenseActivation.update({ where: { id: currentRow.id }, data: { supersededAt: new Date() } });
                await tx.deployment.update({ where: { id: DEPLOYMENT_ROW }, data: { activeLicenseActivationId: row.id } });
                await tx.auditLog.create({
                    data: {
                        tenantId: actor.tenantId,
                        userId: actor.userId,
                        action: decided === 'RENEW' ? 'LICENSE_RENEWED' : decided === 'REPLACE' ? 'LICENSE_REPLACED' : 'LICENSE_ACTIVATED',
                        entity: 'LicenseActivation',
                        entityId: row.id,
                        payload: {
                            licenseId: payload.licenseId,
                            previousLicenseId: currentRow?.licenseId ?? null,
                            keyId: payload.keyId,
                            expiresAt: payload.expiresAt,
                            modules: payload.entitlements.modules,
                            features: payload.entitlements.features,
                            usageLimits: payload.usageLimits,
                            summary: `${decided === 'RENEW' ? 'Renewal' : decided === 'REPLACE' ? 'Replacement' : 'Activation'} of ${payload.licenseId} for ${payload.licensedOrganization}, valid until ${payload.expiresAt.slice(0, 10)}`,
                        },
                        ipAddress: actor.ipAddress ?? null,
                        userAgent: actor.userAgent?.slice(0, 500) ?? null,
                    },
                });
                return decided;
            });
        }
        catch (e) {
            if (!(e instanceof license_verifier_1.LicenseVerificationError))
                throw e;
            await this.audit.log({
                tenantId: actor.tenantId,
                userId: actor.userId,
                action: 'LICENSE_ACTIVATION_REJECTED',
                entity: 'LicenseActivation',
                payload: { requested, code: e.code, summary: `${requested === 'renew' ? 'Perpanjangan' : 'Aktivasi'} ditolak: ${e.message}` },
                ipAddress: actor.ipAddress,
                userAgent: actor.userAgent,
            });
            throw licenseHttpError(e);
        }
        this.invalidate();
        const message = mode === 'RENEW'
            ? `License ${payload.licenseId} renewed until ${payload.expiresAt.slice(0, 10)}.`
            : mode === 'REPLACE'
                ? `License replaced with ${payload.licenseId}.`
                : `Enterprise license ${payload.licenseId} activated.`;
        return { mode, message, status: await this.status(actor.tenantId) };
    }
};
exports.LicensingService = LicensingService;
exports.LicensingService = LicensingService = LicensingService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService])
], LicensingService);
//# sourceMappingURL=licensing.service.js.map