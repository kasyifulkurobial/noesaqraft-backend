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
var ModuleManifestService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModuleManifestService = void 0;
const common_1 = require("@nestjs/common");
let ModuleManifestService = ModuleManifestService_1 = class ModuleManifestService {
    logger = new common_1.Logger(ModuleManifestService_1.name);
    manifests = new Map();
    constructor() {
        this.registerCoreManifests();
    }
    registerCoreManifests() {
        this.register({
            id: 'core.system',
            name: 'Sistem & Konfigurasi',
            version: '1.0.0',
            summary: 'Modul dasar manajemen konfigurasi dan audit sistem Nusa ERP',
            author: 'Nusa ERP Core Team',
            edition: 'community',
            category: 'system',
            sequence: 1,
            isCore: true,
            dependencies: [],
            permissions: [
                {
                    code: 'system:view',
                    name: 'Lihat Konfigurasi Sistem',
                    description: 'Akses melihat status dan konfigurasi sistem',
                    category: 'Sistem',
                },
                {
                    code: 'system:manage',
                    name: 'Kelola Sistem',
                    description: 'Akses mengubah pengaturan platform',
                    category: 'Sistem',
                },
            ],
            navigation: [
                {
                    id: 'nav.system.overview',
                    label: 'Ringkasan Sistem',
                    icon: 'mdi-monitor-dashboard',
                    path: '/system/overview',
                    order: 10,
                    permissions: ['system:view'],
                },
                {
                    id: 'nav.system.modules',
                    label: 'Modul Terpasang',
                    icon: 'mdi-view-grid-plus-outline',
                    path: '/system/modules',
                    order: 20,
                    permissions: ['system:manage'],
                },
            ],
            icon: 'mdi-cog-outline',
            color: '#0D9488',
        });
    }
    register(manifest) {
        if (this.manifests.has(manifest.id)) {
            this.logger.warn(`Modul "${manifest.id}" telah terdaftar sebelumnya. Mengganti definisi manifest.`);
        }
        this.manifests.set(manifest.id, manifest);
        this.logger.log(`Modul terdaftar: ${manifest.name} (${manifest.id}) v${manifest.version} [${manifest.edition}]`);
    }
    getManifest(id) {
        return this.manifests.get(id);
    }
    getAllManifests() {
        return Array.from(this.manifests.values()).sort((a, b) => a.sequence - b.sequence);
    }
    getAllPermissions() {
        const list = [];
        for (const manifest of this.manifests.values()) {
            list.push(...manifest.permissions);
        }
        return list;
    }
    getNavigationForUser(userPermissions = []) {
        const items = [];
        for (const manifest of this.manifests.values()) {
            for (const nav of manifest.navigation) {
                if (!nav.permissions || nav.permissions.length === 0) {
                    items.push(nav);
                }
                else if (nav.permissions.some((p) => userPermissions.includes(p))) {
                    items.push(nav);
                }
            }
        }
        return items.sort((a, b) => a.order - b.order);
    }
};
exports.ModuleManifestService = ModuleManifestService;
exports.ModuleManifestService = ModuleManifestService = ModuleManifestService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [])
], ModuleManifestService);
//# sourceMappingURL=module-manifest.service.js.map