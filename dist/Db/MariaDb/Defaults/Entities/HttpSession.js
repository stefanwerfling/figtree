var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
import { BaseEntity, Column, Entity, Index, PrimaryColumn } from 'typeorm';
let HttpSession = class HttpSession extends BaseEntity {
    unid;
    sid;
    user_unid;
    data;
    expires_at;
};
__decorate([
    PrimaryColumn({ type: 'char', length: 36 }),
    __metadata("design:type", String)
], HttpSession.prototype, "unid", void 0);
__decorate([
    Index('idx_http_session_sid', { unique: true }),
    Column({ type: 'varchar', length: 128 }),
    __metadata("design:type", String)
], HttpSession.prototype, "sid", void 0);
__decorate([
    Index('idx_http_session_user'),
    Column({ type: 'char', length: 36, default: '' }),
    __metadata("design:type", String)
], HttpSession.prototype, "user_unid", void 0);
__decorate([
    Column({ type: 'text' }),
    __metadata("design:type", String)
], HttpSession.prototype, "data", void 0);
__decorate([
    Index('idx_http_session_expires'),
    Column({ type: 'int', unsigned: true, default: 0 }),
    __metadata("design:type", Number)
], HttpSession.prototype, "expires_at", void 0);
HttpSession = __decorate([
    Entity({ name: 'http_session' })
], HttpSession);
export { HttpSession };
//# sourceMappingURL=HttpSession.js.map