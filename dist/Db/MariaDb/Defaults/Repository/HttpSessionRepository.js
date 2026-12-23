import { DBRepositoryUnid } from '../../DBRepositoryUnid.js';
import { LessThanOrEqual, MoreThan } from 'typeorm';
import { HttpSession } from '../Entities/HttpSession.js';
export class HttpSessionRepository extends DBRepositoryUnid {
    static REGISTER_NAME = 'http_session';
    static getInstance() {
        return super.getSingleInstance(HttpSession);
    }
    async findValid(sid, now) {
        const repository = await this._repository;
        return repository.findOne({ where: { sid: sid, expires_at: MoreThan(now) } });
    }
    async write(sid, userUnid, data, expiresAt) {
        const repository = await this._repository;
        await repository.query('INSERT INTO `http_session` (`unid`, `sid`, `user_unid`, `data`, `expires_at`) VALUES (UUID(), ?, ?, ?, ?) ' +
            'ON DUPLICATE KEY UPDATE `user_unid` = VALUES(`user_unid`), `data` = VALUES(`data`), `expires_at` = VALUES(`expires_at`)', [sid, userUnid, data, expiresAt]);
    }
    async extend(sid, expiresAt) {
        const repository = await this._repository;
        await repository.update({ sid: sid }, { expires_at: expiresAt });
    }
    async removeBySid(sid) {
        const repository = await this._repository;
        await repository.delete({ sid: sid });
    }
    async removeByUser(userUnid) {
        const repository = await this._repository;
        return (await repository.delete({ user_unid: userUnid })).affected ?? 0;
    }
    async removeExpired(now) {
        const repository = await this._repository;
        return (await repository.delete({ expires_at: LessThanOrEqual(now) })).affected ?? 0;
    }
}
//# sourceMappingURL=HttpSessionRepository.js.map