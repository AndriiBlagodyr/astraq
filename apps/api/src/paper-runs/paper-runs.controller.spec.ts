import type { INestApplication } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import request from 'supertest';
import { signJwt } from '../auth/jwt';
import { CacheStore, NoCacheStore } from '../common/cache-store';
import { env } from '../common/env';
import { AllExceptionsFilter } from '../common/filters/http-exception.filter';
import { PrismaService } from '../database/prisma.service';
import { PaperRunExistsError, PaperRunNotFoundError } from './paper-runs.repository';
import { PaperRunsModule } from './paper-runs.module';
import { PaperRunsService } from './paper-runs.service';

// The HTTP edge; what the service does is in `paper-trading.int-spec.ts`.
describe('PaperRunsController', () => {
  let app: INestApplication;
  const service = { list: vi.fn(), start: vi.fn(), stop: vi.fn() };

  const USER = '019a0000-0000-7000-8000-000000000001';
  const bearer = `Bearer ${signJwt(USER, 'sid', env.JWT_SECRET, Math.floor(Date.now() / 1000))}`;
  const RUN = '019a0000-0000-7000-8000-0000000000aa';
  const OTHER = '019a0000-0000-7000-8000-0000000000bb';
  const run = {
    id: RUN,
    strategyId: OTHER,
    strategyName: 'Crossover',
    strategyEdited: false,
    portfolioId: OTHER,
    portfolioName: 'Paper',
    ticker: 'AAPL',
    startedOn: '2026-12-30',
    createdAt: '2026-12-30T15:00:00.000Z',
    stoppedAt: null,
    decisions: [],
  };
  const body = { strategyId: OTHER, portfolioId: OTHER, ticker: 'aapl' };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PaperRunsModule],
      providers: [{ provide: APP_PIPE, useClass: ZodValidationPipe }],
    })
      .overrideProvider(CacheStore)
      .useValue(new NoCacheStore())
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(PaperRunsService)
      .useValue(service)
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => vi.resetAllMocks());

  const http = () => request(app.getHttpServer());

  it('rejects requests without a bearer token', async () => {
    await http().get('/paper-runs').expect(401);
    await http().post('/paper-runs').send(body).expect(401);
    await http().post(`/paper-runs/${RUN}/stop`).expect(401);
    expect(service.start).not.toHaveBeenCalled();
  });

  it('starts, lists, and stops as the signed-in user', async () => {
    service.start.mockResolvedValueOnce(run);
    service.list.mockResolvedValueOnce({ runs: [run] });
    service.stop.mockResolvedValueOnce({ ...run, stoppedAt: run.createdAt });

    const started = await http()
      .post('/paper-runs')
      .set('Authorization', bearer)
      .send(body)
      .expect(201);
    expect(started.body).toEqual(run);
    expect(service.start.mock.calls[0]!.slice(0, 2)).toEqual([USER, expect.objectContaining({ strategyId: OTHER })]);

    await http()
      .get(`/paper-runs?portfolioId=${OTHER}`)
      .set('Authorization', bearer)
      .expect(200, { runs: [run] });
    expect(service.list).toHaveBeenCalledWith(USER, expect.objectContaining({ portfolioId: OTHER }));

    await http().post(`/paper-runs/${RUN}/stop`).set('Authorization', bearer).expect(200);
    expect(service.stop).toHaveBeenCalledWith(USER, RUN);
  });

  it('answers what can’t be done with the reason', async () => {
    await http()
      .post('/paper-runs')
      .set('Authorization', bearer)
      .send({ ...body, ticker: '' })
      .expect(400);
    service.start.mockRejectedValueOnce(new PaperRunExistsError('AAPL'));
    await http().post('/paper-runs').set('Authorization', bearer).send(body).expect(409);
    service.stop.mockRejectedValueOnce(new PaperRunNotFoundError(RUN));
    await http().post(`/paper-runs/${RUN}/stop`).set('Authorization', bearer).expect(404);
  });
});
