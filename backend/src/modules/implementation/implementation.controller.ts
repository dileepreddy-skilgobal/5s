import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Request } from 'express';
import { CurrentUser, TenantId } from '../../core/auth/current-user.decorator';
import { AuthenticatedUser } from '../../core/auth/auth.types';
import { Roles } from '../../core/guards/roles.decorator';
import { RoleGroups } from '../../core/guards/role-groups';
import { ActivityLogService } from '../../core/activity/activity-log.service';
import { requestMeta } from '../../core/activity/activity-log.util';
import { ImplementationService } from './implementation.service';

const FILE_REF = /^\/api\/v1\/files\/[0-9a-f-]{36}$/i;
const PROJECT_STATUSES = ['ACTIVE', 'ON_HOLD', 'COMPLETED'];

export class CreateProjectDto {
  @IsString() @MinLength(3) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @IsString() @MaxLength(1000) vision?: string;
  @IsOptional() @IsUUID() championId?: string;
  @IsDateString() startDate: string;
  @IsDateString() targetEndDate: string;
  @IsOptional() @IsDateString() kaizenStartDate?: string;
  @IsOptional() @IsDateString() kaizenEndDate?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) locationIds?: string[];
}

export class UpdateProjectDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120) name?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(1000) vision?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(2000) sortingCriteria?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID() championId?: string | null;
  @IsOptional() @IsIn(PROJECT_STATUSES) status?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() targetEndDate?: string;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsDateString() kaizenStartDate?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsDateString() kaizenEndDate?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID() redTagAreaId?: string | null;
}

export class PhasePlanDto {
  @IsInt() @Min(1) @Max(7) phase: number;
  @IsDateString() plannedStart: string;
  @IsDateString() plannedEnd: string;
}

export class SetPhasesDto {
  @IsArray() @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => PhasePlanDto) phases: PhasePlanDto[];
}

export class AddAreasDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) locationIds: string[];
}

export class UpdateAreaDto {
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsUUID() championId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) teamMemberIds?: string[];
  // Photos arrive as data URLs and are stored before validation; the record keeps the file reference
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(FILE_REF, { message: 'beforePhotoUrl must be an uploaded image' }) beforePhotoUrl?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(FILE_REF, { message: 'proposedAfterPhotoUrl must be an uploaded image' }) proposedAfterPhotoUrl?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @Matches(FILE_REF, { message: 'actualAfterPhotoUrl must be an uploaded image' }) actualAfterPhotoUrl?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(200, { each: true }) keyImprovements?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(200, { each: true }) expectedBenefits?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(200, { each: true }) sustainmentPoints?: string[];
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(80) beforeCaption?: string | null;
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(80) afterCaption?: string | null;
}

export class SetStepDto {
  @IsOptional() @IsUUID() areaId?: string;
  @IsBoolean() done: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@ApiTags('5S Implementation Projects')
@ApiBearerAuth()
@Controller('api/v1/projects')
export class ImplementationController {
  constructor(
    private readonly projects: ImplementationService,
    private readonly activity: ActivityLogService,
  ) {}

  @Get('catalogue')
  @ApiOperation({ summary: 'The seven phases and their steps, how each step is completed, and whether AI image generation is available' })
  catalogue() {
    return this.projects.catalogue();
  }

  @Get()
  @ApiOperation({ summary: 'Projects with progress, current phase and first-two-S completion' })
  list(@TenantId() tenantId: string) {
    return this.projects.list(tenantId);
  }

  @Post()
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @ApiOperation({ summary: 'Create a project with its areas; the Gantt dates are generated from the start and target end' })
  createProject(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateProjectDto) {
    return this.projects.create(tenantId, actor, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Project with phases, step status per area, Sort / Set in order status and storyboard slides' })
  getProject(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.projects.get(tenantId, id, actor);
  }

  @Patch(':id')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @ApiOperation({ summary: 'Edit the project: details, vision, sorting criteria, kaizen days, red-tag area, status' })
  updateProject(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(tenantId, id, actor, dto);
  }

  @Delete(':id')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @ApiOperation({ summary: 'Delete a project (kept in history)' })
  deleteProject(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.projects.remove(tenantId, id, actor);
  }

  @Put(':id/phases')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @ApiOperation({ summary: 'Set the planned dates of the phases (Gantt chart)' })
  setProjectPhases(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SetPhasesDto) {
    return this.projects.setPhases(tenantId, id, actor, dto.phases);
  }

  @Post(':id/phases/reset')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Regenerate the phase dates from the project start and target end' })
  resetProjectPhases(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.projects.resetPhases(tenantId, id, actor);
  }

  @Post(':id/areas')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add areas (locations) to the project' })
  addProjectAreas(@TenantId() tenantId: string, @CurrentUser() actor: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AddAreasDto) {
    return this.projects.addAreas(tenantId, id, actor, dto.locationIds);
  }

  @Patch(':id/areas/:areaId')
  @Roles(...RoleGroups.SHOPFLOOR_REPORTERS)
  @ApiOperation({ summary: "Edit an area's champion and team (managers) or its storyboard slide (also the area's owner or champion)" })
  updateProjectArea(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
    @Body() dto: UpdateAreaDto,
  ) {
    return this.projects.updateArea(tenantId, id, areaId, actor, dto);
  }

  @Delete(':id/areas/:areaId')
  @Roles(...RoleGroups.PROJECT_MANAGERS)
  @ApiOperation({ summary: 'Remove an area from the project (its team, slide and confirmations are removed)' })
  removeProjectArea(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
  ) {
    return this.projects.removeArea(tenantId, id, areaId, actor);
  }

  @Post(':id/areas/:areaId/proposed-after')
  @Roles(...RoleGroups.SHOPFLOOR_REPORTERS)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Start making the proposed 'after' picture from the before photo with AI (poll the project for the result)" })
  generateProposedAfter(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
  ) {
    return this.projects.requestProposedAfter(tenantId, id, areaId, actor);
  }

  @Post(':id/areas/:areaId/suggest-text')
  @Roles(...RoleGroups.SHOPFLOOR_REPORTERS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Draft the slide's captions, key improvements, expected benefits and sustainment points from the before photo (not saved)" })
  suggestSlideText(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('areaId', new ParseUUIDPipe()) areaId: string,
  ) {
    return this.projects.suggestSlideText(tenantId, id, areaId, actor);
  }

  @Put(':id/steps/:stepKey')
  @Roles(...RoleGroups.SHOPFLOOR_REPORTERS)
  @ApiOperation({ summary: 'Confirm (or un-confirm) a step that is done by hand, for the project or one area' })
  setProjectStep(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('stepKey') stepKey: string,
    @Body() dto: SetStepDto,
  ) {
    return this.projects.setStep(tenantId, id, stepKey, actor, dto);
  }

  @Get(':id/storyboard')
  @ApiOperation({ summary: 'Storyboard slides as PDF or PowerPoint (format=pdf | pptx); areaId exports one area' })
  async storyboard(
    @TenantId() tenantId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('format') format = 'pdf',
    @Query('areaId') areaId?: string,
  ) {
    const fmt = format.toLowerCase();
    if (fmt !== 'pdf' && fmt !== 'pptx') throw new BadRequestException('format must be pdf or pptx');
    if (areaId && !/^[0-9a-f-]{36}$/i.test(areaId)) throw new BadRequestException('areaId must be a UUID');
    const out = await this.projects.storyboard(tenantId, id, actor, fmt, areaId);
    // Data leaving the system is part of the audit trail
    await this.activity.record({
      tenantId,
      actorId: actor.userId,
      actorEmail: actor.email,
      action: 'EXPORT_STORYBOARD',
      entityType: 'ImplementationProject',
      entityId: id,
      outcome: 'SUCCESS',
      statusCode: 200,
      summary: `Exported the ${out.projectCode} storyboard as ${fmt.toUpperCase()} (${out.slides} area slide${out.slides === 1 ? '' : 's'})`,
      changes: { format: fmt, slides: out.slides, areaId: areaId ?? null },
      ...requestMeta(req),
    });
    return new StreamableFile(out.file, { type: out.contentType, disposition: `attachment; filename="${out.filename}"`, length: out.file.length });
  }
}
