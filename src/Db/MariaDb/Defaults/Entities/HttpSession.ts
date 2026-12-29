import {BaseEntity, Column, Entity, Index, PrimaryColumn} from 'typeorm';

/**
 * Logged-in session of the web UI (express-session store, see DbSessionStore)
 */
@Entity({name: 'http_session'})
export class HttpSession extends BaseEntity {

    /**
     * Unid — CHAR(36) like the migration, so `synchronize` leaves the table alone (`DBBaseEntityUnid` maps its uuid
     * to VARCHAR(36), hence no base class here). Set by `UUID()` in `HttpSessionRepository.write()`.
     */
    @PrimaryColumn({type: 'char', length: 36})
    public unid!: string;

    /**
     * Session id from the cookie
     */
    @Index('idx_http_session_sid', {unique: true})
    @Column({type: 'varchar', length: 128})
    public sid!: string;

    /**
     * Logged-in user
     */
    @Index('idx_http_session_user')
    @Column({type: 'char', length: 36, default: ''})
    public user_unid!: string;

    /**
     * Session data (JSON)
     */
    @Column({type: 'text'})
    public data!: string;

    /**
     * Expiry (unix seconds)
     */
    @Index('idx_http_session_expires')
    @Column({type: 'int', unsigned: true, default: 0})
    public expires_at!: number;

}