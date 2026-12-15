import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { PaginatedCrmCustomersResponse } from '@nusa-erp/core-manifest';
export interface FindCrmRecordsOptions {
    where: Prisma.CrmRecordWhereInput;
    skip: number;
    take: number;
    orderBy: Prisma.CrmRecordOrderByWithRelationInput;
}
export interface FindCrmActivitiesOptions {
    where: Prisma.CrmActivityWhereInput;
    skip: number;
    take: number;
    orderBy: Prisma.CrmActivityOrderByWithRelationInput;
}
export declare class CrmRepository {
    private readonly prisma;
    constructor(prisma: PrismaService);
    private customerStats;
    findCustomers(tenantId: string, companyId: string, opts: {
        search?: string;
        page: number;
        limit: number;
        sortBy: 'name' | 'opportunitiesCount' | 'expectedRevenue';
        sortOrder: 'asc' | 'desc';
    }): Promise<PaginatedCrmCustomersResponse>;
    findStages(tenantId: string, companyId: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    }[]>;
    findAllStages(tenantId: string, companyId: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    }[]>;
    findStageById(tenantId: string, companyId: string, id: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    } | null>;
    findDefaultStage(tenantId: string, companyId: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    } | null>;
    findStageByName(companyId: string, name: string, excludeId?: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    } | null>;
    createStage(data: Prisma.CrmStageCreateInput): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    }>;
    updateStage(id: string, data: Prisma.CrmStageUpdateInput): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    }>;
    deleteStage(id: string): Promise<{
        id: string;
        tenantId: string;
        companyId: string;
        name: string;
        createdAt: Date;
        updatedAt: Date;
        isActive: boolean;
        sequence: number;
        isDefault: boolean;
        isWonStage: boolean;
        isFolded: boolean;
        requirements: string | null;
    }>;
    countStageOpportunities(companyId: string, stageId: string): Promise<number>;
    countRecords(where: Prisma.CrmRecordWhereInput): Promise<number>;
    findRecords(options: FindCrmRecordsOptions): Promise<({
        contact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        utmCampaign: {
            id: string;
            name: string;
        } | null;
        utmMedium: {
            id: string;
            name: string;
        } | null;
        utmSource: {
            id: string;
            name: string;
        } | null;
        _count: {
            activities: number;
        };
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        team: {
            id: string;
            name: string;
        } | null;
        stage: {
            id: string;
            name: string;
            sequence: number;
        } | null;
        owner: {
            id: string;
            email: string;
            fullName: string;
        } | null;
        lostReasonRef: {
            id: string;
            name: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmRecordStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        version: number;
        description: string | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        currencyCode: string;
        createdById: string | null;
        teamId: string | null;
        source: string | null;
        updatedById: string | null;
        recordType: import("@prisma/client").$Enums.CrmRecordType;
        title: string;
        contactName: string | null;
        contactTitle: string | null;
        expectedRevenue: Prisma.Decimal;
        probability: number;
        expectedClosingDate: Date | null;
        autoAssigned: boolean;
        assignedAt: Date | null;
        priority: import("@prisma/client").$Enums.CrmPriority;
        priorityStars: number;
        lostReason: string | null;
        lostReasonDetail: string | null;
        convertedAt: Date | null;
        dateClosed: Date | null;
        dateStageChange: Date | null;
        contactId: string | null;
        stageId: string | null;
        ownerId: string | null;
        lostReasonId: string | null;
        utmCampaignId: string | null;
        utmMediumId: string | null;
        utmSourceId: string | null;
    })[]>;
    findRecordById(tenantId: string, companyId: string, id: string): Promise<({
        contact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
            type: import("@prisma/client").$Enums.ContactType;
        } | null;
        utmCampaign: {
            id: string;
            name: string;
        } | null;
        utmMedium: {
            id: string;
            name: string;
        } | null;
        utmSource: {
            id: string;
            name: string;
        } | null;
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        team: {
            id: string;
            name: string;
        } | null;
        stage: {
            id: string;
            name: string;
            sequence: number;
        } | null;
        activities: ({
            assignee: {
                id: string;
                email: string;
                fullName: string;
            } | null;
        } & {
            status: import("@prisma/client").$Enums.CrmActivityStatus;
            id: string;
            tenantId: string;
            companyId: string;
            createdAt: Date;
            updatedAt: Date;
            description: string | null;
            createdById: string | null;
            assignedToId: string | null;
            type: import("@prisma/client").$Enums.CrmActivityType;
            updatedById: string | null;
            title: string;
            dueAt: Date;
            completedAt: Date | null;
            crmRecordId: string;
        })[];
        owner: {
            id: string;
            email: string;
            fullName: string;
        } | null;
        lostReasonRef: {
            id: string;
            name: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmRecordStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        version: number;
        description: string | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        currencyCode: string;
        createdById: string | null;
        teamId: string | null;
        source: string | null;
        updatedById: string | null;
        recordType: import("@prisma/client").$Enums.CrmRecordType;
        title: string;
        contactName: string | null;
        contactTitle: string | null;
        expectedRevenue: Prisma.Decimal;
        probability: number;
        expectedClosingDate: Date | null;
        autoAssigned: boolean;
        assignedAt: Date | null;
        priority: import("@prisma/client").$Enums.CrmPriority;
        priorityStars: number;
        lostReason: string | null;
        lostReasonDetail: string | null;
        convertedAt: Date | null;
        dateClosed: Date | null;
        dateStageChange: Date | null;
        contactId: string | null;
        stageId: string | null;
        ownerId: string | null;
        lostReasonId: string | null;
        utmCampaignId: string | null;
        utmMediumId: string | null;
        utmSourceId: string | null;
    }) | null>;
    createRecord(data: Prisma.CrmRecordCreateInput): Promise<{
        contact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
        } | null;
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        team: {
            id: string;
            name: string;
        } | null;
        stage: {
            id: string;
            name: string;
        } | null;
        owner: {
            id: string;
            email: string;
            fullName: string;
        } | null;
        lostReasonRef: {
            id: string;
            name: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmRecordStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        version: number;
        description: string | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        currencyCode: string;
        createdById: string | null;
        teamId: string | null;
        source: string | null;
        updatedById: string | null;
        recordType: import("@prisma/client").$Enums.CrmRecordType;
        title: string;
        contactName: string | null;
        contactTitle: string | null;
        expectedRevenue: Prisma.Decimal;
        probability: number;
        expectedClosingDate: Date | null;
        autoAssigned: boolean;
        assignedAt: Date | null;
        priority: import("@prisma/client").$Enums.CrmPriority;
        priorityStars: number;
        lostReason: string | null;
        lostReasonDetail: string | null;
        convertedAt: Date | null;
        dateClosed: Date | null;
        dateStageChange: Date | null;
        contactId: string | null;
        stageId: string | null;
        ownerId: string | null;
        lostReasonId: string | null;
        utmCampaignId: string | null;
        utmMediumId: string | null;
        utmSourceId: string | null;
    }>;
    updateRecord(id: string, data: Prisma.CrmRecordUpdateInput): Promise<{
        contact: {
            id: string;
            name: string;
            email: string | null;
            phone: string | null;
        } | null;
        tags: {
            tag: {
                id: string;
                name: string;
                colorHex: string | null;
            };
        }[];
        team: {
            id: string;
            name: string;
        } | null;
        stage: {
            id: string;
            name: string;
        } | null;
        owner: {
            id: string;
            email: string;
            fullName: string;
        } | null;
        lostReasonRef: {
            id: string;
            name: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmRecordStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        email: string | null;
        version: number;
        description: string | null;
        street: string | null;
        street2: string | null;
        city: string | null;
        province: string | null;
        postalCode: string | null;
        phone: string | null;
        website: string | null;
        currencyCode: string;
        createdById: string | null;
        teamId: string | null;
        source: string | null;
        updatedById: string | null;
        recordType: import("@prisma/client").$Enums.CrmRecordType;
        title: string;
        contactName: string | null;
        contactTitle: string | null;
        expectedRevenue: Prisma.Decimal;
        probability: number;
        expectedClosingDate: Date | null;
        autoAssigned: boolean;
        assignedAt: Date | null;
        priority: import("@prisma/client").$Enums.CrmPriority;
        priorityStars: number;
        lostReason: string | null;
        lostReasonDetail: string | null;
        convertedAt: Date | null;
        dateClosed: Date | null;
        dateStageChange: Date | null;
        contactId: string | null;
        stageId: string | null;
        ownerId: string | null;
        lostReasonId: string | null;
        utmCampaignId: string | null;
        utmMediumId: string | null;
        utmSourceId: string | null;
    }>;
    countActivities(where: Prisma.CrmActivityWhereInput): Promise<number>;
    findActivities(options: FindCrmActivitiesOptions): Promise<({
        crmRecord: {
            id: string;
            recordType: import("@prisma/client").$Enums.CrmRecordType;
            title: string;
        };
        assignee: {
            id: string;
            email: string;
            fullName: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmActivityStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        description: string | null;
        createdById: string | null;
        assignedToId: string | null;
        type: import("@prisma/client").$Enums.CrmActivityType;
        updatedById: string | null;
        title: string;
        dueAt: Date;
        completedAt: Date | null;
        crmRecordId: string;
    })[]>;
    findActivityById(tenantId: string, companyId: string, id: string): Promise<({
        crmRecord: {
            id: string;
            recordType: import("@prisma/client").$Enums.CrmRecordType;
            title: string;
        };
        assignee: {
            id: string;
            email: string;
            fullName: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmActivityStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        description: string | null;
        createdById: string | null;
        assignedToId: string | null;
        type: import("@prisma/client").$Enums.CrmActivityType;
        updatedById: string | null;
        title: string;
        dueAt: Date;
        completedAt: Date | null;
        crmRecordId: string;
    }) | null>;
    createActivity(data: Prisma.CrmActivityCreateInput): Promise<{
        crmRecord: {
            id: string;
            recordType: import("@prisma/client").$Enums.CrmRecordType;
            title: string;
        };
        assignee: {
            id: string;
            email: string;
            fullName: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmActivityStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        description: string | null;
        createdById: string | null;
        assignedToId: string | null;
        type: import("@prisma/client").$Enums.CrmActivityType;
        updatedById: string | null;
        title: string;
        dueAt: Date;
        completedAt: Date | null;
        crmRecordId: string;
    }>;
    updateActivity(id: string, data: Prisma.CrmActivityUpdateInput): Promise<{
        crmRecord: {
            id: string;
            recordType: import("@prisma/client").$Enums.CrmRecordType;
            title: string;
        };
        assignee: {
            id: string;
            email: string;
            fullName: string;
        } | null;
    } & {
        status: import("@prisma/client").$Enums.CrmActivityStatus;
        id: string;
        tenantId: string;
        companyId: string;
        createdAt: Date;
        updatedAt: Date;
        description: string | null;
        createdById: string | null;
        assignedToId: string | null;
        type: import("@prisma/client").$Enums.CrmActivityType;
        updatedById: string | null;
        title: string;
        dueAt: Date;
        completedAt: Date | null;
        crmRecordId: string;
    }>;
    getPipelineBoard(tenantId: string, companyId: string, options?: {
        perStageLimit?: number;
        teamId?: string;
        ownerId?: string;
    }): Promise<{
        stages: {
            stage: {
                id: string;
                companyId: string;
                name: string;
                sequence: number;
                isActive: boolean;
                isDefault: boolean;
                isWonStage: boolean;
                isFolded: boolean;
                requirements: string | null;
                opportunityCount: number;
                totalExpectedRevenue: string;
                createdAt: string;
                updatedAt: string;
            };
            opportunities: {
                id: string;
                companyId: string;
                recordType: import("@prisma/client").$Enums.CrmRecordType;
                title: string;
                contactId: string | null;
                contactName: string | null;
                contactTitle: string | null;
                email: string | null;
                phone: string | null;
                website: string | null;
                street: string | null;
                street2: string | null;
                city: string | null;
                province: string | null;
                postalCode: string | null;
                source: string | null;
                stageId: string | null;
                stageName: string;
                ownerId: string | null;
                ownerName: string | null;
                teamId: string | null;
                teamName: string | null;
                expectedRevenue: string;
                currencyCode: string;
                probability: number;
                expectedClosingDate: string | null;
                priority: import("@prisma/client").$Enums.CrmPriority;
                priorityStars: number;
                status: import("@prisma/client").$Enums.CrmRecordStatus;
                lostReason: string | null;
                lostReasonId: string | null;
                lostReasonName: string | null;
                lostReasonDetail: string | null;
                convertedAt: string | null;
                dateClosed: string | null;
                dateStageChange: string | null;
                tags: any[];
                version: number;
                createdAt: string;
                updatedAt: string;
            }[];
            totalRevenue: string;
            opportunityCount: number;
            hasMore: boolean;
        }[];
        totalPipelineRevenue: string;
        totalActiveOpportunities: number;
    }>;
    findDuplicates(tenantId: string, companyId: string, criteria: {
        email?: string;
        phone?: string;
        name?: string;
        excludeRecordId?: string;
    }): Promise<{
        status: import("@prisma/client").$Enums.CrmRecordStatus;
        id: string;
        createdAt: Date;
        email: string | null;
        phone: string | null;
        recordType: import("@prisma/client").$Enums.CrmRecordType;
        title: string;
        contactName: string | null;
        expectedRevenue: Prisma.Decimal;
    }[]>;
    getDashboardMetrics(tenantId: string, companyId: string): Promise<{
        totalActiveLeads: number;
        totalActiveOpportunities: number;
        wonOpportunitiesCount: number;
        lostOpportunitiesCount: number;
        totalExpectedPipelineRevenue: string;
        weightedPipelineRevenue: string;
        overdueActivitiesCount: number;
        conversionRate: number;
        opportunitiesByStage: {
            stageId: string;
            stageName: string;
            count: number;
            totalRevenue: string;
        }[];
        recentOpportunities: {
            id: string;
            companyId: string;
            recordType: import("@prisma/client").$Enums.CrmRecordType;
            title: string;
            contactId: string | null;
            contactName: string | null;
            email: string | null;
            phone: string | null;
            source: string | null;
            stageId: string | null;
            stageName: string | null;
            ownerId: string | null;
            ownerName: string | null;
            expectedRevenue: string;
            currencyCode: string;
            probability: number;
            expectedClosingDate: string | null;
            priority: import("@prisma/client").$Enums.CrmPriority;
            status: import("@prisma/client").$Enums.CrmRecordStatus;
            lostReason: string | null;
            convertedAt: string | null;
            version: number;
            createdAt: string;
            updatedAt: string;
        }[];
        upcomingActivities: {
            id: string;
            companyId: string;
            crmRecordId: string;
            crmRecordTitle: string;
            crmRecordType: import("@prisma/client").$Enums.CrmRecordType;
            type: import("@prisma/client").$Enums.CrmActivityType;
            title: string;
            description: string | null;
            assignedToId: string | null;
            assignedToName: string | null;
            dueAt: string;
            completedAt: string | null;
            status: import("@prisma/client").$Enums.CrmActivityStatus;
            createdById: string | null;
            createdAt: string;
            updatedAt: string;
            isOverdue: boolean;
        }[];
    }>;
}
