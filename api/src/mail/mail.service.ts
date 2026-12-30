import { Global, Injectable, Logger, Module } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { AppConfig } from '../config.js';

const letters = {
  confirm: {
    ar: [
      'أكد بريدك في وينكي',
      'افتح الرابط ده عشان تأكد إن البريد بتاعك. الرابط شغال لمدة يوم.',
      'لو مش انت اللي طلبته، تجاهل الرسالة.',
    ],
    en: [
      'Confirm your email for Winky',
      'Open this link to confirm that this email is yours. It works for one day.',
      'If you did not ask for it, ignore this email.',
    ],
  },
  reset: {
    ar: [
      'كلمة سر جديدة لوينكي',
      'افتح الرابط ده عشان تختار كلمة سر جديدة. الرابط شغال نص ساعة ومرة واحدة.',
      'لو مش انت اللي طلبته، تجاهل الرسالة. كلمة السر زي ما هي.',
    ],
    en: [
      'A new password for Winky',
      'Open this link to choose a new password. It works once, for half an hour.',
      'If you did not ask for it, ignore this email. Your password has not changed.',
    ],
  },
} as const;

@Injectable()
export class MailService {
  private readonly transport;
  private readonly from: string;

  constructor(config: AppConfig) {
    this.transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : undefined;
    this.from = config.mailFrom;
  }

  get isOn(): boolean {
    return !!this.transport;
  }

  /** Sent without waiting, so the time it takes tells nobody whether the address exists. */
  later(to: string, letter: keyof typeof letters, language: string, link: string): void {
    const [subject, body, note] = letters[letter][language === 'ar' ? 'ar' : 'en'];
    this.transport
      ?.sendMail({ from: this.from, to, subject, text: `${body}\n\n${link}\n\n${note}\n` })
      .catch((error: Error) => new Logger('Mail').error(error.message));
  }
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
