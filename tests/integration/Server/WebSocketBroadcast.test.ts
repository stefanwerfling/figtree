/* eslint-disable max-classes-per-file */
import {AddressInfo} from 'net';
import {createServer, Server as HttpServer} from 'http';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {WebSocket} from 'ws';
import {ClusterEvents} from '../../../src/Cluster/ClusterEvents.js';
import {ClusterRegistry} from '../../../src/Cluster/ClusterRegistry.js';
import {BaseHttpServer} from '../../../src/Server/HttpServer/BaseHttpServer.js';
import {WebSocketContext, WebSocketEndpoint, WebSocketEndpointOptions} from '../../../src/Server/HttpServer/WebSocket/WebSocketEndpoint.js';
import {WebSocketServer} from '../../../src/Server/HttpServer/WebSocket/WebSocketServer.js';
import {IPCSharedStore} from '../../../src/SharedStore/IPCSharedStore.js';

class TestHttpServer extends BaseHttpServer {

    public constructor(http: HttpServer) {
        super({realm: 'test', session: {secret: 'x', cookie_path: '/', ssl_path: '', max_age: 60_000}});
        this._server = http;
    }

}

/**
 * Room endpoint: a connection only receives broadcasts for its `?room=`
 */
class RoomEndpoint extends WebSocketEndpoint {

    public getPath(): string {
        return '/ws/room';
    }

    public getOptions(): WebSocketEndpointOptions {
        return {};
    }

    public override acceptsBroadcast(ctx: WebSocketContext, message: unknown): boolean {
        const room = new URL(ctx.request.url ?? '/', 'http://x').searchParams.get('room');
        return (message as {room?: string;}).room === room;
    }

}

class OtherEndpoint extends WebSocketEndpoint {

    public getPath(): string {
        return '/ws/other';
    }

    public getOptions(): WebSocketEndpointOptions {
        return {};
    }

}

type Worker = {http: HttpServer; wss: WebSocketServer; port: number;};

const startWorker = async(): Promise<Worker> => {
    const http = createServer();
    await new Promise<void>((resolve) => {
        http.listen(0, '127.0.0.1', () => resolve());
    });

    const wss = new WebSocketServer(new TestHttpServer(http), {heartbeatMs: 0});
    wss.addEndpoint(new RoomEndpoint());
    wss.addEndpoint(new OtherEndpoint());
    wss.start();

    return {http: http, wss: wss, port: (http.address() as AddressInfo).port};
};

const stopWorker = async(worker: Worker): Promise<void> => {
    await worker.wss.stop();
    await new Promise<void>((resolve) => {
        worker.http.close(() => resolve());
    });
};

/**
 * Open a client and collect the messages it receives
 */
const connect = async(worker: Worker, path: string): Promise<{ws: WebSocket; messages: unknown[];}> => {
    const ws = new WebSocket(`ws://127.0.0.1:${worker.port}${path}`);
    const messages: unknown[] = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())));

    await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
    });

    return {ws: ws, messages: messages};
};

const settle = async(): Promise<void> => new Promise((resolve) => {
    setTimeout(resolve, 100);
});

describe('WebSocketServer broadcast', () => {

    const workers: Worker[] = [];
    const clients: WebSocket[] = [];

    beforeEach(() => {
        ClusterEvents.reset();
        (ClusterRegistry as unknown as {_instance: ClusterRegistry | null;})._instance = null;
    });

    afterEach(async() => {
        for (const ws of clients.splice(0)) {
            ws.close();
        }

        await Promise.all(workers.splice(0).map(stopWorker));
        ClusterEvents.reset();
        (ClusterRegistry as unknown as {_instance: ClusterRegistry | null;})._instance = null;
    });

    it('without a cluster: reaches the matching connections of the endpoint only', async() => {
        const worker = await startWorker();
        workers.push(worker);
        const roomA = await connect(worker, '/ws/room?room=a');
        const roomB = await connect(worker, '/ws/room?room=b');
        const other = await connect(worker, '/ws/other');
        clients.push(roomA.ws, roomB.ws, other.ws);

        await worker.wss.broadcast('/ws/room', {room: 'a', text: 'hi'});
        await settle();

        expect(roomA.messages).toEqual([{room: 'a', text: 'hi'}]);
        expect(roomB.messages).toEqual([]);
        expect(other.messages).toEqual([]);
    });

    it('with a cluster store: goes through the store and reaches the connections of every server', async() => {
        const store = new IPCSharedStore();
        await store.init();
        ClusterRegistry.initialize(store);
        await ClusterEvents.start();
        const publish = vi.spyOn(store, 'publish');

        const w1 = await startWorker();
        const w2 = await startWorker();
        workers.push(w1, w2);
        const c1 = await connect(w1, '/ws/room?room=a');
        const c2 = await connect(w2, '/ws/room?room=a');
        clients.push(c1.ws, c2.ws);

        await w1.wss.broadcast('/ws/room', {room: 'a', text: 'all'});
        await settle();

        expect(publish).toHaveBeenCalledWith(`${ClusterEvents.PREFIX}${WebSocketServer.BROADCAST_CHANNEL}`, {path: '/ws/room', message: {room: 'a', text: 'all'}});
        expect(c1.messages).toEqual([{room: 'a', text: 'all'}]);
        expect(c2.messages).toEqual([{room: 'a', text: 'all'}]);
    });

    it('broadcastLocal returns the number of connections and ignores unknown paths', async() => {
        const worker = await startWorker();
        workers.push(worker);
        const a1 = await connect(worker, '/ws/room?room=a');
        const a2 = await connect(worker, '/ws/room?room=a');
        clients.push(a1.ws, a2.ws);

        expect(worker.wss.broadcastLocal('/ws/room', {room: 'a'})).toBe(2);
        expect(worker.wss.broadcastLocal('/ws/unknown', {room: 'a'})).toBe(0);
    });

    it('a stopped server no longer receives broadcasts', async() => {
        const worker = await startWorker();
        const spy = vi.spyOn(worker.wss, 'broadcastLocal');
        await worker.wss.stop();
        await new Promise<void>((resolve) => {
            worker.http.close(() => resolve());
        });

        await ClusterEvents.emit(WebSocketServer.BROADCAST_CHANNEL, {path: '/ws/room', message: {}});

        expect(spy).not.toHaveBeenCalled();
    });

});