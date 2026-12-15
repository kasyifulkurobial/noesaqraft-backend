import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { SwitchCompanyDto } from './dto/switch-company.dto';
import { AuthenticatedRequestUser } from './decorators/current-user.decorator';
import { AuthSessionResponse } from '@nusa-erp/core-manifest';
export declare class AuthController {
    private readonly authService;
    constructor(authService: AuthService);
    login(dto: LoginDto, req: Request, res: Response): Promise<{
        message: string;
        session: AuthSessionResponse;
        token?: string;
    }>;
    logout(req: any, res: Response, user: AuthenticatedRequestUser): Promise<{
        message: string;
    }>;
    getMe(user: AuthenticatedRequestUser): Promise<AuthSessionResponse>;
    switchCompany(dto: SwitchCompanyDto, req: any, user: AuthenticatedRequestUser): Promise<{
        message: string;
        session: AuthSessionResponse;
    }>;
}
