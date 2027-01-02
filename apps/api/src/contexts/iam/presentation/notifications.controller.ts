import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  notificationChannelTypeSchema,
  smtpTestSchema,
  upsertNotificationChannelSchema,
  webPushSubscriptionSchema,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';

@Controller('api/v1/notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
  ) {}

  @Get()
  listMyNotifications(
    @CurrentActor() actor: RequestContextActor,
    @Query('limit') limit?: string,
  ) {
    return this.notificationHub.listMyNotifications(actor, limit ? Number(limit) : 30);
  }

  @Post(':id/read')
  markRead(@CurrentActor() actor: RequestContextActor, @Param('id') id: string) {
    return this.notificationHub.markAsRead(actor, id);
  }

  @Post('read-all')
  markAllRead(@CurrentActor() actor: RequestContextActor) {
    return this.notificationHub.markAllAsRead(actor);
  }

  @Post('push-subscriptions')
  savePushSubscription(
    @CurrentActor() actor: RequestContextActor,
    @Headers('user-agent') userAgent: string | undefined,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(webPushSubscriptionSchema, rawBody);
    return this.notificationHub.savePushSubscription(actor, body, userAgent);
  }

  @Get('channels')
  getChannels(@CurrentActor() actor: RequestContextActor) {
    return this.notificationHub.getChannelSettings(actor);
  }

  @Put('channels/:channelType')
  upsertChannel(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('channelType') rawChannelType: string,
    @Body() rawBody: unknown,
  ) {
    const channelType = validateWithZod(notificationChannelTypeSchema, rawChannelType);
    const body = validateWithZod(upsertNotificationChannelSchema, rawBody);
    return this.notificationHub.upsertChannelSetting(actor, channelType, body, headers);
  }

  @Post('channels/:channelType/test')
  testChannel(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('channelType') rawChannelType: string,
  ) {
    const channelType = validateWithZod(notificationChannelTypeSchema, rawChannelType);
    return this.notificationHub.sendTestChannel(actor, channelType, headers);
  }

  @Post('smtp-test')
  testSmtp(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(smtpTestSchema, rawBody);
    return this.notificationHub.sendTestSmtpEmail(actor, body.toEmail, headers);
  }
}
