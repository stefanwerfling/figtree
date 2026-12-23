import { DBRepositoryUnid } from '../../DBRepositoryUnid.js';
import { HttpSession } from '../Entities/HttpSession.js';
export declare class HttpSessionRepository extends DBRepositoryUnid<HttpSession> {
    static REGISTER_NAME: string;
    static getInstance(): HttpSessionRepository;
    findValid(sid: string, now: number): Promise<HttpSession | null>;
    write(sid: string, userUnid: string, data: string, expiresAt: number): Promise<void>;
    extend(sid: string, expiresAt: number): Promise<void>;
    removeBySid(sid: string): Promise<void>;
    removeByUser(userUnid: string): Promise<number>;
    removeExpired(now: number): Promise<number>;
}
