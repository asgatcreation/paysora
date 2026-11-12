import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ChangeMemberRoleInput,
  type CreateBusinessInput,
  type InviteMemberInput,
  type UpdateBusinessInput,
  changeMemberRoleSchema,
  createBusinessSchema,
  inviteMemberSchema,
  updateBusinessSchema,
} from '@paysora/shared';

import type { AuthenticatedUser, RequestContext } from '../auth/auth.types.js';
import { CurrentBusiness, CurrentUser, Ctx } from '../auth/current-user.decorator.js';
import { PermissionsGuard } from '../auth/permissions.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { MailService } from '../mail/mail.service.js';
import { BusinessesService } from './businesses.service.js';

@ApiTags('businesses')
@Controller('businesses')
@UseGuards(SessionGuard, PermissionsGuard)
export class BusinessesController {
  constructor(
    private readonly businesses: BusinessesService,
    private readonly mail: MailService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Every workspace the signed-in user belongs to.' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.businesses.listForUser(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a workspace. The creator becomes its owner.' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    // The pipe is attached to this parameter, not to the method. A method-level
    // @UsePipes runs against EVERY parameter, including @CurrentUser, which
    // silently replaced the user object with a parsed body and lost its id.
    @Body(new ZodValidationPipe(createBusinessSchema)) body: CreateBusinessInput,
  ) {
    return this.businesses.create(user.id, body);
  }

  @Get('current')
  @ApiOperation({ summary: 'The workspace this session is currently looking at.' })
  current(@Ctx() ctx: RequestContext) {
    // Wrapped rather than returning a bare null, which serialises to an empty
    // body and is awkward for the client to tell apart from a failed request.
    return { business: ctx.business ?? null };
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Switch the active workspace for this session.' })
  activate(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return this.businesses.setActiveBusiness(ctx.sessionId, ctx.user.id, id);
  }

  @Get('current/profile')
  @RequirePermission('invoice:view')
  @ApiOperation({ summary: 'Full profile and onboarding checklist for the active workspace.' })
  profile(@CurrentBusiness() business: NonNullable<RequestContext['business']>) {
    return this.businesses.findBySlugOrId(business.id);
  }

  @Patch('current/profile')
  @RequirePermission('settings:manage')
  @ApiOperation({ summary: 'Update the business profile.' })
  update(
    @CurrentBusiness() business: NonNullable<RequestContext['business']>,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateBusinessSchema)) body: UpdateBusinessInput,
  ) {
    return this.businesses.update(business.id, user.id, body);
  }

  @Get('current/members')
  @RequirePermission('invoice:view')
  @ApiOperation({ summary: 'Members and pending invitations.' })
  members(@CurrentBusiness() business: NonNullable<RequestContext['business']>) {
    return this.businesses.listMembers(business.id);
  }

  @Post('current/members')
  @RequirePermission('team:manage')
  @ApiOperation({ summary: 'Invite someone to the workspace.' })
  async invite(
    @CurrentBusiness() business: NonNullable<RequestContext['business']>,
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(inviteMemberSchema)) body: InviteMemberInput,
  ) {
    const { invitation, token } = await this.businesses.invite(business.id, user.id, body);

    await this.mail.send({
      to: body.email,
      subject: `${user.name} invited you to ${business.name} on Paysora`,
      text:
        `${user.name} has invited you to join ${business.name} on Paysora as ${body.role}.\n\n` +
        `Accept the invitation:\n/invitations/accept?token=${token}\n\n` +
        `This invitation expires in 7 days.`,
    });

    // The token is never returned over the API: it exists only in the email.
    return { id: invitation.id, email: invitation.email, role: invitation.role };
  }

  @Patch('current/members/:membershipId')
  @RequirePermission('team:manage')
  @ApiOperation({ summary: "Change a member's role." })
  changeRole(
    @CurrentBusiness() business: NonNullable<RequestContext['business']>,
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId') membershipId: string,
    @Body(new ZodValidationPipe(changeMemberRoleSchema)) body: ChangeMemberRoleInput,
  ) {
    return this.businesses.changeMemberRole(business.id, user.id, membershipId, body.role);
  }

  @Delete('current/members/:membershipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('team:manage')
  @ApiOperation({ summary: 'Remove a member from the workspace.' })
  remove(
    @CurrentBusiness() business: NonNullable<RequestContext['business']>,
    @CurrentUser() user: AuthenticatedUser,
    @Param('membershipId') membershipId: string,
  ) {
    return this.businesses.removeMember(business.id, user.id, membershipId);
  }
}
