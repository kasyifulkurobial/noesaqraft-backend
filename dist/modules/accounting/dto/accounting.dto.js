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
exports.QueryMatchingBillsDto = exports.ApproveMatchDto = exports.UpdateMatchPolicyDto = exports.ImportBankCsvDto = exports.CreateMatchDto = exports.QueryStatementLinesDto = exports.CreateStatementLinesDto = exports.StatementLineDto = exports.UnlockPeriodDto = exports.CreatePeriodDto = exports.QueryAsOfDto = exports.QueryRangeDto = exports.QueryLedgerDto = exports.QueryEntriesDto = exports.ReverseEntryDto = exports.ReasonDto = exports.OptionalVersionDto = exports.VersionDto = exports.UpdateManualEntryDto = exports.CreateManualEntryDto = exports.ManualEntryLineDto = exports.UpdateJournalDto = exports.QueryAccountsDto = exports.UpdateAccountDto = exports.CreateAccountDto = void 0;
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const to_number_1 = require("../../../common/to-number");
const MONEY = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };
const MAX_AMOUNT = 9999999999999;
const TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'];
const GROUPS = [
    'CURRENT_ASSET', 'FIXED_ASSET', 'OTHER_ASSET', 'CURRENT_LIABILITY', 'LONG_TERM_LIABILITY', 'EQUITY',
    'RETAINED_EARNINGS', 'OPERATING_REVENUE', 'OTHER_INCOME', 'COST_OF_SALES', 'OPERATING_EXPENSE', 'OTHER_EXPENSE',
];
const toInt = ({ value }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const toBool = ({ value }) => (value === undefined || value === '' ? undefined : value === true || value === 'true');
class CreateAccountDto {
    code;
    name;
    type;
    reportGroup;
    parentId;
    reconcilable;
    cashFlowActivity;
}
exports.CreateAccountDto = CreateAccountDto;
__decorate([
    (0, class_validator_1.Matches)(/^[0-9]{3,10}(\.[0-9]{1,4})?$/, { message: 'The account code has 3–10 digits (optional sub-code, e.g. 6100.01)' }),
    __metadata("design:type", String)
], CreateAccountDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], CreateAccountDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(TYPES, { message: 'Invalid account type' }),
    __metadata("design:type", Object)
], CreateAccountDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(GROUPS, { message: 'Invalid report group' }),
    __metadata("design:type", Object)
], CreateAccountDto.prototype, "reportGroup", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], CreateAccountDto.prototype, "parentId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CreateAccountDto.prototype, "reconcilable", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OPERATING', 'INVESTING', 'FINANCING'], { message: 'Invalid cash flow activity' }),
    __metadata("design:type", Object)
], CreateAccountDto.prototype, "cashFlowActivity", void 0);
class UpdateAccountDto {
    code;
    name;
    type;
    reportGroup;
    parentId;
    reconcilable;
    cashFlowActivity;
    isActive;
}
exports.UpdateAccountDto = UpdateAccountDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.Matches)(/^[0-9]{3,10}(\.[0-9]{1,4})?$/, { message: 'The account code has 3–10 digits (optional sub-code, e.g. 6100.01)' }),
    __metadata("design:type", String)
], UpdateAccountDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateAccountDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(TYPES),
    __metadata("design:type", Object)
], UpdateAccountDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(GROUPS),
    __metadata("design:type", Object)
], UpdateAccountDto.prototype, "reportGroup", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateAccountDto.prototype, "parentId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateAccountDto.prototype, "reconcilable", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['OPERATING', 'INVESTING', 'FINANCING'], { message: 'Invalid cash flow activity' }),
    __metadata("design:type", Object)
], UpdateAccountDto.prototype, "cashFlowActivity", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateAccountDto.prototype, "isActive", void 0);
class QueryAccountsDto {
    type;
    search;
    includeArchived;
}
exports.QueryAccountsDto = QueryAccountsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(TYPES),
    __metadata("design:type", Object)
], QueryAccountsDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryAccountsDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryAccountsDto.prototype, "includeArchived", void 0);
class UpdateJournalDto {
    name;
    defaultAccountId;
    isActive;
}
exports.UpdateJournalDto = UpdateJournalDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", String)
], UpdateJournalDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], UpdateJournalDto.prototype, "defaultAccountId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateJournalDto.prototype, "isActive", void 0);
class ManualEntryLineDto {
    accountId;
    partnerId;
    label;
    debit;
    credit;
    analyticDistribution;
}
exports.ManualEntryLineDto = ManualEntryLineDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select an account' }),
    __metadata("design:type", String)
], ManualEntryLineDto.prototype, "accountId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", Object)
], ManualEntryLineDto.prototype, "partnerId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: 'Enter a line label' }),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], ManualEntryLineDto.prototype, "label", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Debit must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Debit cannot be negative' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], ManualEntryLineDto.prototype, "debit", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'Credit must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0, { message: 'Credit cannot be negative' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], ManualEntryLineDto.prototype, "credit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)({ message: 'Invalid analytic distribution' }),
    __metadata("design:type", Object)
], ManualEntryLineDto.prototype, "analyticDistribution", void 0);
class CreateManualEntryDto {
    journalId;
    date;
    reference;
    lines;
}
exports.CreateManualEntryDto = CreateManualEntryDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a journal' }),
    __metadata("design:type", String)
], CreateManualEntryDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", String)
], CreateManualEntryDto.prototype, "date", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The reference needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], CreateManualEntryDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(2, { message: 'A journal entry needs at least two lines' }),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ManualEntryLineDto),
    __metadata("design:type", Array)
], CreateManualEntryDto.prototype, "lines", void 0);
class UpdateManualEntryDto {
    version;
    journalId;
    date;
    reference;
    lines;
}
exports.UpdateManualEntryDto = UpdateManualEntryDto;
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], UpdateManualEntryDto.prototype, "version", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], UpdateManualEntryDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid date format' }),
    __metadata("design:type", String)
], UpdateManualEntryDto.prototype, "date", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], UpdateManualEntryDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(2, { message: 'A journal entry needs at least two lines' }),
    (0, class_validator_1.ArrayMaxSize)(200),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => ManualEntryLineDto),
    __metadata("design:type", Array)
], UpdateManualEntryDto.prototype, "lines", void 0);
class VersionDto {
    version;
}
exports.VersionDto = VersionDto;
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version is required' }),
    __metadata("design:type", Number)
], VersionDto.prototype, "version", void 0);
class OptionalVersionDto {
    version;
}
exports.OptionalVersionDto = OptionalVersionDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsInt)({ message: 'The document version must be a whole number' }),
    __metadata("design:type", Number)
], OptionalVersionDto.prototype, "version", void 0);
class ReasonDto extends VersionDto {
    reason;
}
exports.ReasonDto = ReasonDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(3, { message: 'The reason needs at least 3 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], ReasonDto.prototype, "reason", void 0);
class ReverseEntryDto extends ReasonDto {
    date;
}
exports.ReverseEntryDto = ReverseEntryDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid reversal date' }),
    __metadata("design:type", String)
], ReverseEntryDto.prototype, "date", void 0);
class QueryEntriesDto {
    status;
    search;
    page;
    limit;
}
exports.QueryEntriesDto = QueryEntriesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'POSTED', 'REVERSED', 'CANCELLED']),
    __metadata("design:type", String)
], QueryEntriesDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(100),
    __metadata("design:type", String)
], QueryEntriesDto.prototype, "search", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryEntriesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryEntriesDto.prototype, "limit", void 0);
class QueryLedgerDto {
    accountId;
    journalId;
    dateFrom;
    dateTo;
    page;
    limit;
}
exports.QueryLedgerDto = QueryLedgerDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select an account' }),
    __metadata("design:type", String)
], QueryLedgerDto.prototype, "accountId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryLedgerDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryLedgerDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryLedgerDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryLedgerDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(500),
    __metadata("design:type", Number)
], QueryLedgerDto.prototype, "limit", void 0);
class QueryRangeDto {
    dateFrom;
    dateTo;
    compare;
}
exports.QueryRangeDto = QueryRangeDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryRangeDto.prototype, "dateFrom", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryRangeDto.prototype, "dateTo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], QueryRangeDto.prototype, "compare", void 0);
class QueryAsOfDto {
    asOf;
}
exports.QueryAsOfDto = QueryAsOfDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsDateString)({ strict: true }),
    __metadata("design:type", String)
], QueryAsOfDto.prototype, "asOf", void 0);
class CreatePeriodDto {
    name;
    startDate;
    endDate;
}
exports.CreatePeriodDto = CreatePeriodDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2),
    (0, class_validator_1.MaxLength)(60),
    __metadata("design:type", String)
], CreatePeriodDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid start date format' }),
    __metadata("design:type", String)
], CreatePeriodDto.prototype, "startDate", void 0);
__decorate([
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid end date format' }),
    __metadata("design:type", String)
], CreatePeriodDto.prototype, "endDate", void 0);
class UnlockPeriodDto {
    reason;
}
exports.UnlockPeriodDto = UnlockPeriodDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(5, { message: 'The unlock reason needs at least 5 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], UnlockPeriodDto.prototype, "reason", void 0);
class StatementLineDto {
    transactionDate;
    description;
    reference;
    externalId;
    amount;
}
exports.StatementLineDto = StatementLineDto;
__decorate([
    (0, class_validator_1.IsDateString)({}, { message: 'Invalid transaction date format' }),
    __metadata("design:type", String)
], StatementLineDto.prototype, "transactionDate", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(2, { message: 'The description needs at least 2 characters' }),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], StatementLineDto.prototype, "description", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], StatementLineDto.prototype, "reference", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(120),
    __metadata("design:type", Object)
], StatementLineDto.prototype, "externalId", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.NotEquals)(0, { message: 'The amount cannot be 0' }),
    (0, class_validator_1.Min)(-MAX_AMOUNT),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], StatementLineDto.prototype, "amount", void 0);
class CreateStatementLinesDto {
    journalId;
    lines;
}
exports.CreateStatementLinesDto = CreateStatementLinesDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a bank or cash journal' }),
    __metadata("design:type", String)
], CreateStatementLinesDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1),
    (0, class_validator_1.ArrayMaxSize)(500),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => StatementLineDto),
    __metadata("design:type", Array)
], CreateStatementLinesDto.prototype, "lines", void 0);
class QueryStatementLinesDto {
    journalId;
    status;
    page;
    limit;
}
exports.QueryStatementLinesDto = QueryStatementLinesDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], QueryStatementLinesDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['UNRECONCILED', 'PARTIAL', 'RECONCILED']),
    __metadata("design:type", String)
], QueryStatementLinesDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryStatementLinesDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(200),
    __metadata("design:type", Number)
], QueryStatementLinesDto.prototype, "limit", void 0);
class CreateMatchDto {
    statementLineId;
    entryLineId;
    amount;
}
exports.CreateMatchDto = CreateMatchDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CreateMatchDto.prototype, "statementLineId", void 0);
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], CreateMatchDto.prototype, "entryLineId", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY, { message: 'The match amount must be a number (max. 2 decimals)' }),
    (0, class_validator_1.Min)(0.01, { message: 'The match amount must be greater than 0' }),
    (0, class_validator_1.Max)(MAX_AMOUNT),
    __metadata("design:type", Number)
], CreateMatchDto.prototype, "amount", void 0);
class ImportBankCsvDto {
    journalId;
    csvText;
    preset;
    yearHint;
    dryRun;
}
exports.ImportBankCsvDto = ImportBankCsvDto;
__decorate([
    (0, class_validator_1.IsUUID)('all', { message: 'Select a bank or cash journal' }),
    __metadata("design:type", String)
], ImportBankCsvDto.prototype, "journalId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(5, { message: 'Paste or upload a valid CSV file' }),
    (0, class_validator_1.MaxLength)(90_000, { message: 'The CSV file is too large. Import it in parts.' }),
    __metadata("design:type", String)
], ImportBankCsvDto.prototype, "csvText", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['AUTO', 'BCA', 'MANDIRI', 'BRI', 'GENERIC']),
    __metadata("design:type", String)
], ImportBankCsvDto.prototype, "preset", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(2000),
    (0, class_validator_1.Max)(2100),
    __metadata("design:type", Number)
], ImportBankCsvDto.prototype, "yearHint", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toBool),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], ImportBankCsvDto.prototype, "dryRun", void 0);
class UpdateMatchPolicyDto {
    quantityTolerancePercent;
    priceTolerancePercent;
    blockPosting;
    requirePurchaseOrder;
}
exports.UpdateMatchPolicyDto = UpdateMatchPolicyDto;
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateMatchPolicyDto.prototype, "quantityTolerancePercent", void 0);
__decorate([
    (0, to_number_1.ToNumber)(),
    (0, class_validator_1.IsNumber)(MONEY),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], UpdateMatchPolicyDto.prototype, "priceTolerancePercent", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateMatchPolicyDto.prototype, "blockPosting", void 0);
__decorate([
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateMatchPolicyDto.prototype, "requirePurchaseOrder", void 0);
class ApproveMatchDto {
    invoiceLineId;
    reason;
}
exports.ApproveMatchDto = ApproveMatchDto;
__decorate([
    (0, class_validator_1.IsUUID)('all'),
    __metadata("design:type", String)
], ApproveMatchDto.prototype, "invoiceLineId", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(5, { message: 'The approval reason needs at least 5 characters' }),
    (0, class_validator_1.MaxLength)(500),
    __metadata("design:type", String)
], ApproveMatchDto.prototype, "reason", void 0);
class QueryMatchingBillsDto {
    status;
    page;
    limit;
}
exports.QueryMatchingBillsDto = QueryMatchingBillsDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['DRAFT', 'POSTED']),
    __metadata("design:type", String)
], QueryMatchingBillsDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], QueryMatchingBillsDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(toInt),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(50),
    __metadata("design:type", Number)
], QueryMatchingBillsDto.prototype, "limit", void 0);
//# sourceMappingURL=accounting.dto.js.map