import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

// This public channel carries only an invalidation signal, never account or order data.
@WebSocketGateway({ transports: ['websocket'] })
export class InventoryGateway {
  @WebSocketServer() private readonly server!: Server;

  inventoryChanged() { this.server.emit('catalog:changed'); }
}
