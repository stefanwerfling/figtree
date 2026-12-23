import {DBBaseEntityUnid} from '../../DBBaseEntityUnid.js';
import {Column, Entity, Index} from 'typeorm';

/**
 * Logged-in session of the web UI (express-session store, see DbSessionStore)
 */
@Entity({name: 'http_session'})
export class HttpSession extends DBBaseEntityUnid {

    /**
     * Session id from the cookie
     */
    @Index({unique: true})
    @Column({type: 'varchar', length: 128})
    public sid!: string;

    /**
     * Logged-in user
     */
    @Index()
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
    @Index()
    @Column({type: 'int', unsigned: true, default: 0})
    public expires_at!: number;

}