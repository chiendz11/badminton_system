import amqp, { type ChannelModel, type ConfirmChannel } from 'amqplib';

import type { ContentEvent } from './content-events';

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');

export interface EventPublisher {
    publish(event: ContentEvent): Promise<void>;
    close(): Promise<void>;
}

/** Cùng exchange/routing-key/thuộc tính message với identity & booking-core. */
export class RabbitEventPublisher implements EventPublisher {
    private connection?: ChannelModel;
    private channel?: ConfirmChannel;

    constructor(
        private readonly url: string,
        private readonly exchange = 'badminton.events',
    ) { }

    async publish(event: ContentEvent): Promise<void> {
        try {
            if (!this.channel) {
                const connection = await amqp.connect(this.url, { timeout: 5000 });
                const reset = () => {
                    this.channel = undefined;
                    this.connection = undefined;
                };
                connection.on('error', reset);
                connection.on('close', reset);
                const channel = await connection.createConfirmChannel();
                channel.on('error', reset);
                channel.on('close', reset);
                await channel.assertExchange(this.exchange, 'topic', { durable: true });
                this.connection = connection;
                this.channel = channel;
            }
            const channel = this.channel;
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(
                    () => reject(new Error('RabbitMQ confirm timeout')),
                    5000,
                );
                channel.publish(
                    this.exchange,
                    event.type,
                    Buffer.from(JSON.stringify(event)),
                    {
                        persistent: true,
                        contentType: 'application/json',
                        messageId: event.id,
                        correlationId: event.correlationId,
                        type: event.type,
                        timestamp: Math.floor(Date.now() / 1000),
                    },
                    (error) => {
                        clearTimeout(timer);
                        if (error) reject(error);
                        else resolve();
                    },
                );
            });
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async close(): Promise<void> {
        const connection = this.connection;
        this.channel = undefined;
        this.connection = undefined;
        await connection?.close().catch(() => { });
    }
}
