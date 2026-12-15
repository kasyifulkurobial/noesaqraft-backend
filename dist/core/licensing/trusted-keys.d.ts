import { Logger } from '@nestjs/common';
import type { TrustRegistry } from './license-verifier';
export declare function loadTrustRegistry(env?: NodeJS.ProcessEnv, logger?: Logger): TrustRegistry;
