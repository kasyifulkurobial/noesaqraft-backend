import { AuthenticatedRequestUser } from '../auth/decorators/current-user.decorator';
import { TaxesService } from './taxes.service';
import { CreateTaxCodeDto, CreateWithholdingTaxCodeDto, QueryTaxCodesDto, UpdateTaxCodeDto, UpdateWithholdingTaxCodeDto } from './dto/tax-code.dto';
export declare class TaxesController {
    private readonly taxes;
    constructor(taxes: TaxesService);
    list(user: AuthenticatedRequestUser, q: QueryTaxCodesDto): Promise<import("@nusa-erp/core-manifest").TaxCodeDto[]>;
    create(user: AuthenticatedRequestUser, dto: CreateTaxCodeDto): Promise<import("@nusa-erp/core-manifest").TaxCodeDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateTaxCodeDto): Promise<import("@nusa-erp/core-manifest").TaxCodeDto>;
    listWithholding(user: AuthenticatedRequestUser, q: QueryTaxCodesDto): Promise<import("@nusa-erp/core-manifest").WithholdingTaxCodeDto[]>;
    createWithholding(user: AuthenticatedRequestUser, dto: CreateWithholdingTaxCodeDto): Promise<import("@nusa-erp/core-manifest").WithholdingTaxCodeDto>;
    putWithholding(user: AuthenticatedRequestUser, id: string, dto: UpdateWithholdingTaxCodeDto): Promise<import("@nusa-erp/core-manifest").WithholdingTaxCodeDto>;
    patchWithholding(user: AuthenticatedRequestUser, id: string, dto: UpdateWithholdingTaxCodeDto): Promise<import("@nusa-erp/core-manifest").WithholdingTaxCodeDto>;
}
