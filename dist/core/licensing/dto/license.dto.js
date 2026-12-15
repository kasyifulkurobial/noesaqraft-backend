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
Object.defineProperty(exports, "__esModule", { value: true });
exports.LicenseHistoryQueryDto = exports.LICENSE_HISTORY_ACTIONS = exports.LicenseArtifactDto = void 0;
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const core_manifest_1 = require("@nusa-erp/core-manifest");
class LicenseArtifactDto {
    license;
}
exports.LicenseArtifactDto = LicenseArtifactDto;
__decorate([
    (0, class_validator_1.IsString)({ message: 'License content must be text' }),
    (0, class_validator_1.MinLength)(20, { message: 'License content is too short' }),
    (0, class_validator_1.MaxLength)(core_manifest_1.LICENSE_MAX_ARTIFACT_LENGTH, { message: `License content exceeds ${core_manifest_1.LICENSE_MAX_ARTIFACT_LENGTH} characters` }),
    __metadata("design:type", String)
], LicenseArtifactDto.prototype, "license", void 0);
exports.LICENSE_HISTORY_ACTIONS = ['LICENSE_ACTIVATED', 'LICENSE_RENEWED', 'LICENSE_REPLACED', 'LICENSE_ACTIVATION_REJECTED'];
class LicenseHistoryQueryDto {
    page = 1;
    pageSize = 20;
    action;
}
exports.LicenseHistoryQueryDto = LicenseHistoryQueryDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Object)
], LicenseHistoryQueryDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Object)
], LicenseHistoryQueryDto.prototype, "pageSize", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(exports.LICENSE_HISTORY_ACTIONS, { message: 'Unknown history type' }),
    __metadata("design:type", String)
], LicenseHistoryQueryDto.prototype, "action", void 0);
//# sourceMappingURL=license.dto.js.map