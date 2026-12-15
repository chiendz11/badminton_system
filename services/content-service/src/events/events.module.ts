import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { MetricsService } from '../health/metrics.service';
import { OutboxRelayService } from './outbox-relay.service';
import {
    MongooseOutboxRepository,
    OUTBOX_REPOSITORY,
} from './outbox.repository';
import { OutboxEvent, OutboxEventSchema } from './outbox.schema';
import { OutboxService } from './outbox.service';

@Global()
@Module({
    imports: [
        MongooseModule.forFeature([
            { name: OutboxEvent.name, schema: OutboxEventSchema },
        ]),
    ],
    providers: [
        MetricsService,
        { provide: OUTBOX_REPOSITORY, useClass: MongooseOutboxRepository },
        OutboxService,
        OutboxRelayService,
    ],
    exports: [MetricsService, OutboxService],
})
export class EventsModule { }
