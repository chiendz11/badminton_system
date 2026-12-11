import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import {
  CreateSubscriptionPlanDto,
  ListSubscriptionPlansDto,
  ListSubscriptionsDto,
  SubscriptionCheckoutDto,
  UpdateSubscriptionPlanDto,
} from "./dto/subscription.dto";
import { SubscriptionsService } from "./subscriptions.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1")
export class SubscriptionsController {
  constructor(
    @Inject(SubscriptionsService)
    private readonly service: SubscriptionsService,
  ) {}

  @Get("subscription-plans")
  listPlans(
    @Query() query: ListSubscriptionPlansDto,
    @Req() req: AuthRequest,
  ) {
    return this.service.listPlans(query, req.actor);
  }

  @Post("subscription-plans")
  @UseGuards(AuthGuard)
  createPlan(
    @Req() req: AuthRequest,
    @Body() data: CreateSubscriptionPlanDto,
  ) {
    return this.service.createPlan(req.actor, data);
  }

  @Patch("subscription-plans/:id")
  @UseGuards(AuthGuard)
  updatePlan(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: UpdateSubscriptionPlanDto,
  ) {
    return this.service.updatePlan(req.actor, id, data);
  }

  @Get("subscriptions")
  @UseGuards(AuthGuard)
  listAllSubscriptions(
    @Req() req: AuthRequest,
    @Query() query: ListSubscriptionsDto,
  ) {
    return this.service.listAllSubscriptions(req.actor, query);
  }

  @Get("centers/:centerId/subscription")
  @UseGuards(AuthGuard)
  getCenterSubscription(
    @Req() req: AuthRequest,
    @Param("centerId", uuid) centerId: string,
  ) {
    return this.service.getCenterSubscription(req.actor, centerId);
  }

  @Post("centers/:centerId/subscription/checkout")
  @UseGuards(AuthGuard)
  checkout(
    @Req() req: AuthRequest,
    @Param("centerId", uuid) centerId: string,
    @Body() data: SubscriptionCheckoutDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.checkout(req.actor, centerId, data, key);
  }
}
