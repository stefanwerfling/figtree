import {DBRepositoryUnid} from '../../DBRepositoryUnid.js';
import {LessThanOrEqual, MoreThan} from 'typeorm';
import {HttpSession} from '../Entities/HttpSession.js';

/**
 * Logged-in UI sessions
 */
export class HttpSessionRepository extends DBRepositoryUnid<HttpSession> {

    public static REGISTER_NAME = 'http_session';

    /**
     * Return the instance
     * @return {HttpSessionRepository}
     */
    public static getInstance(): HttpSessionRepository {
        return super.getSingleInstance(HttpSession);
    }

    /**
     * Session by id, only while it has not expired
     * @param {string} sid
     * @param {number} now unix seconds
     * @return {HttpSession|null}
     */
    public async findValid(sid: string, now: number): Promise<HttpSession | null> {
        const repository = await this._repository;

        return repository.findOne({where: {sid: sid, expires_at: MoreThan(now)}});
    }

    /**
     * Insert or replace a session in one statement
     * @param {string} sid
     * @param {string} userUnid
     * @param {string} data JSON
     * @param {number} expiresAt unix seconds
     * @return {void}
     */
    public async write(sid: string, userUnid: string, data: string, expiresAt: number): Promise<void> {
        const repository = await this._repository;

        await repository.query(
            'INSERT INTO `http_session` (`unid`, `sid`, `user_unid`, `data`, `expires_at`) VALUES (UUID(), ?, ?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE `user_unid` = VALUES(`user_unid`), `data` = VALUES(`data`), `expires_at` = VALUES(`expires_at`)',
            [sid, userUnid, data, expiresAt]
        );
    }

    /**
     * Extend a session
     * @param {string} sid
     * @param {number} expiresAt unix seconds
     * @return {void}
     */
    public async extend(sid: string, expiresAt: number): Promise<void> {
        const repository = await this._repository;

        await repository.update({sid: sid}, {expires_at: expiresAt});
    }

    /**
     * Remove a session
     * @param {string} sid
     * @return {void}
     */
    public async removeBySid(sid: string): Promise<void> {
        const repository = await this._repository;

        await repository.delete({sid: sid});
    }

    /**
     * Remove all sessions of a user
     * @param {string} userUnid
     * @return {number} removed sessions
     */
    public async removeByUser(userUnid: string): Promise<number> {
        const repository = await this._repository;

        return (await repository.delete({user_unid: userUnid})).affected ?? 0;
    }

    /**
     * Remove expired sessions
     * @param {number} now unix seconds
     * @return {number} removed sessions
     */
    public async removeExpired(now: number): Promise<number> {
        const repository = await this._repository;

        return (await repository.delete({expires_at: LessThanOrEqual(now)})).affected ?? 0;
    }

}