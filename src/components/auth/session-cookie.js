import { parse } from 'cookie';
import { config } from '../../config/index.js';

const NAME = '__Host-sid';
const OPTIONS = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };

export const parseCookie = (req) => parse(req.headers.cookie ?? '')[NAME];
export const setCookie = (res, token) => res.cookie(NAME, token, { ...OPTIONS, maxAge: config.session.maxMs });
export const clearCookie = (res) => res.clearCookie(NAME, OPTIONS);
