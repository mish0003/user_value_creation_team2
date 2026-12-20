import {it,expect} from 'vitest';
import {emailLink,phoneLink} from './contactLinks';
it('creates usable contact actions',()=>{expect(emailLink('customer@example.test')).toBe('mailto:customer@example.test');expect(phoneLink('+31 (0)6 1234-5678')).toBe('tel:+310612345678');});
it('keeps invalid addresses and URI parameters out of contact actions',()=>{expect(emailLink('customer@example.test?bcc=other@example.test')).toBeNull();expect(emailLink('invalid')).toBeNull();expect(phoneLink('javascript:alert(1)')).toBeNull();});
