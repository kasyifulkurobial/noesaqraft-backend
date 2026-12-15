import type { CollaborationActor } from './activities.service';
export declare function canAccessDocumentType(actor: CollaborationActor, documentType: string): boolean;
export declare function assertDocumentAccess(actor: CollaborationActor, documentType: string): void;
export declare function accessibleDocumentTypes(actor: CollaborationActor): string[] | null;
