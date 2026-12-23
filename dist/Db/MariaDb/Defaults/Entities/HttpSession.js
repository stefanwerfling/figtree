import { __decorate, __metadata } from "tslib";
import { DBBaseEntityUnid } from '../../DBBaseEntityUnid.js';
import { Column, Entity, Index } from 'typeorm';
let HttpSession = class HttpSession extends DBBaseEntityUnid {
    sid;
    user_unid;
    data;
    expires_at;
};
__decorate([
    Index({ unique: true }),
    Column({ type: 'varchar', length: 128 }),
    __metadata("design:type", String)
], HttpSession.prototype, "sid", void 0);
__decorate([
    Index(),
    Column({ type: 'char', length: 36, default: '' }),
    __metadata("design:type", String)
], HttpSession.prototype, "user_unid", void 0);
__decorate([
    Column({ type: 'text' }),
    __metadata("design:type", String)
], HttpSession.prototype, "data", void 0);
__decorate([
    Index(),
    Column({ type: 'int', unsigned: true, default: 0 }),
    __metadata("design:type", Number)
], HttpSession.prototype, "expires_at", void 0);
HttpSession = __decorate([
    Entity({ name: 'http_session' })
], HttpSession);
export { HttpSession };
//# sourceMappingURL=HttpSession.js.map