import { BaseEntity } from 'typeorm';
export declare class HttpSession extends BaseEntity {
    unid: string;
    sid: string;
    user_unid: string;
    data: string;
    expires_at: number;
}
