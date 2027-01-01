import {it,expect} from 'vitest';
import {emailLink,phoneLink} from './contactLinks';
it('creates usable contact actions',()=>{expect(emailLink('customer@example.test')).toBe('mailto:customer@example.test');expect(phoneLink('+31 (0)6 1234-5678')).toBe('tel:+31612345678');});
it('drops the trunk prefix (0) only after a country code',()=>{expect(phoneLink('+31 6 12345678')).toBe('tel:+31612345678');expect(phoneLink('06 1234 5678')).toBe('tel:0612345678');expect(phoneLink('(010) 123 4567')).toBe('tel:0101234567');});
it('keeps invalid addresses and URI parameters out of contact actions',()=>{expect(emailLink('customer@example.test?bcc=other@example.test')).toBeNull();expect(emailLink('invalid')).toBeNull();expect(phoneLink('javascript:alert(1)')).toBeNull();});
