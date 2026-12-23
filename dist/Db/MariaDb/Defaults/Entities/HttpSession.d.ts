import { DBBaseEntityUnid } from '../../DBBaseEntityUnid.js';
export declare class HttpSession extends DBBaseEntityUnid {
    sid: string;
    user_unid: string;
    data: string;
    expires_at: number;
}
