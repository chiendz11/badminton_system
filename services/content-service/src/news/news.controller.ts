import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Patch,
    Post,
    Put,
    Query,
    UseGuards,
} from '@nestjs/common';
import type { Actor } from '@badminton/auth-contracts';

import { AuthGuard } from '../common/auth/auth.guard';
import {
    CurrentActor,
    MaybeActor,
} from '../common/auth/current-actor.decorator';
import { OptionalAuthGuard } from '../common/auth/optional-auth.guard';
import { IdempotencyKey } from '../common/idempotency';
import { RequestId } from '../common/http/request-id.decorator';
import { ResourceIdPipe } from '../common/resource-id.pipe';
import { Roles, RolesGuard } from '../common/guards/roles.guard';
import { CreateNewsDto } from './dto/create-news.dto';
import { ListNewsQuery } from './dto/list-news.query';
import { PublishNewsDto } from './dto/publish-news.dto';
import { UpdateNewsDto } from './dto/update-news.dto';
import { NewsService } from './news.service';

@Controller('content/news')
export class NewsController {
    constructor(private readonly newsService: NewsService) { }

    // Công khai: chỉ PUBLISHED. Có Bearer => manager/admin thấy thêm theo quyền.
    @Get()
    @UseGuards(OptionalAuthGuard)
    list(@Query() query: ListNewsQuery, @MaybeActor() actor?: Actor) {
        return this.newsService.list(actor, query);
    }

    @Get(':id')
    @UseGuards(OptionalAuthGuard)
    findOne(
        @Param('id', ResourceIdPipe) id: string,
        @MaybeActor() actor?: Actor,
    ) {
        return this.newsService.findOne(actor, id);
    }

    // super_admin tạo tin hệ thống (DRAFT/PENDING_REVIEW); center_manager đề xuất sự kiện cho sân của mình.
    @Post()
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin', 'center_manager')
    create(
        @Body() dto: CreateNewsDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() key: string,
        @RequestId() requestId: string,
    ) {
        return this.newsService.create(actor, dto, key, requestId);
    }

    @Patch(':id')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin', 'center_manager')
    update(
        @Param('id', ResourceIdPipe) id: string,
        @Body() dto: UpdateNewsDto,
        @CurrentActor() actor: Actor,
        // PATCH tự nhiên idempotent; header vẫn bắt buộc theo contract để client thống nhất.
        @IdempotencyKey() _key: string,
        @RequestId() requestId: string,
    ) {
        return this.newsService.update(actor, id, dto, requestId);
    }

    // Chỉ super_admin: duyệt / từ chối (kèm lý do) / lưu trữ.
    @Put(':id/publication')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin')
    publish(
        @Param('id', ResourceIdPipe) id: string,
        @Body() dto: PublishNewsDto,
        @CurrentActor() actor: Actor,
        @IdempotencyKey() _key: string,
        @RequestId() requestId: string,
    ) {
        return this.newsService.publish(actor, id, dto, requestId);
    }

    @Delete(':id')
    @UseGuards(AuthGuard, RolesGuard)
    @Roles('super_admin')
    remove(@Param('id', ResourceIdPipe) id: string) {
        return this.newsService.remove(id);
    }
}
