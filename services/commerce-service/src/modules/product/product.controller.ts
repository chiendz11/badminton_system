import type { Actor } from "@badminton/auth-contracts";
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { CreateProductDto, ListProductsQueryDto } from "./product.dto";
import { ProductService } from "./product.service";

@Controller("products")
@UseGuards(AuthGuard, RolesGuard)
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Get()
  @Roles("center_manager", "super_admin")
  list(@Query() query: ListProductsQueryDto) {
    return this.productService.list(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Roles("center_manager", "super_admin")
  create(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() dto: CreateProductDto,
  ) {
    return this.productService.create(actor, idempotencyKey, dto);
  }
}