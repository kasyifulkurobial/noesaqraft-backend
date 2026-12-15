import { type AuthenticatedRequestUser } from '../../core/auth/decorators/current-user.decorator';
import { OperationTypesService } from './operation-types.service';
import { CreateOperationTypeConfigDto, QueryOperationTypesDto, UpdateOperationTypeConfigDto } from './dto/inventory.dto';
export declare class OperationTypesController {
    private readonly operationTypes;
    constructor(operationTypes: OperationTypesService);
    list(user: AuthenticatedRequestUser, query: QueryOperationTypesDto): Promise<import("@nusa-erp/core-manifest").OperationTypeConfigDto[]>;
    get(user: AuthenticatedRequestUser, id: string): Promise<import("@nusa-erp/core-manifest").OperationTypeConfigDto>;
    create(user: AuthenticatedRequestUser, dto: CreateOperationTypeConfigDto): Promise<import("@nusa-erp/core-manifest").OperationTypeConfigDto>;
    update(user: AuthenticatedRequestUser, id: string, dto: UpdateOperationTypeConfigDto): Promise<import("@nusa-erp/core-manifest").OperationTypeConfigDto>;
}
