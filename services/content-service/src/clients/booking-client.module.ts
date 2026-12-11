import { Module } from '@nestjs/common';

import { BOOKING_CORE_CLIENT, HttpBookingCoreClient } from './booking-core.client';

@Module({
    providers: [{ provide: BOOKING_CORE_CLIENT, useClass: HttpBookingCoreClient }],
    exports: [BOOKING_CORE_CLIENT],
})
export class BookingClientModule { }
