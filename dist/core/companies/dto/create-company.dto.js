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
exports.CreateCompanyDto = void 0;
const class_validator_1 = require("class-validator");
class CreateCompanyDto {
    code;
    name;
    currency;
    country;
}
exports.CreateCompanyDto = CreateCompanyDto;
__decorate([
    (0, class_validator_1.IsString)({ message: 'Company code must be text' }),
    (0, class_validator_1.IsNotEmpty)({ message: 'Company code is required' }),
    (0, class_validator_1.MinLength)(2, { message: 'Company code must be at least 2 characters' }),
    (0, class_validator_1.MaxLength)(10, { message: 'Company code can be at most 10 characters' }),
    (0, class_validator_1.Matches)(/^[A-Z0-9_-]+$/, {
        message: 'Company code may contain only uppercase letters, digits, hyphens and underscores',
    }),
    __metadata("design:type", String)
], CreateCompanyDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)({ message: 'Company name must be text' }),
    (0, class_validator_1.IsNotEmpty)({ message: 'Company name is required' }),
    (0, class_validator_1.MinLength)(2, { message: 'Company name must be at least 2 characters' }),
    __metadata("design:type", String)
], CreateCompanyDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)({ message: 'Currency must be text' }),
    (0, class_validator_1.MaxLength)(3, { message: 'Currency code can be at most 3 characters' }),
    __metadata("design:type", String)
], CreateCompanyDto.prototype, "currency", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)({ message: 'Country code must be text' }),
    (0, class_validator_1.MaxLength)(2, { message: 'Country code can be at most 2 characters' }),
    __metadata("design:type", String)
], CreateCompanyDto.prototype, "country", void 0);
//# sourceMappingURL=create-company.dto.js.map