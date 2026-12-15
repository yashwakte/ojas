import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CampaignBannerService } from './campaign-banner.service';
import { environment } from '../../environments/environment';
import { CampaignBannerConfig } from '../models/interfaces';

describe('CampaignBannerService', () => {
  let service: CampaignBannerService;
  let httpMock: HttpTestingController;

  const config: CampaignBannerConfig = {
    id: 'b1',
    title: 'Festive Sale',
    subtitle: 'Save big',
    ctaText: 'Shop Now',
    ctaLink: '/products',
    backgroundImageUrl: '',
    isActive: true,
    featuredSectionTitle: 'This Campaign',
    featuredProductIds: ['p1'],
    fallbackBestsellerProductIds: [],
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  const SNAPSHOT_KEY = 'ojas_campaign_banners_v1';

  beforeEach(() => {
    localStorage.removeItem(SNAPSHOT_KEY);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CampaignBannerService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.removeItem(SNAPSHOT_KEY);
  });

  it('draws the banners this browser last saw at once, then takes the fresh list', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    expect(JSON.parse(localStorage.getItem(SNAPSHOT_KEY)!)).toEqual([config]);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const next = TestBed.inject(CampaignBannerService);
    const ctl = TestBed.inject(HttpTestingController);
    // Before the API has said anything: a waking server no longer means an empty home page.
    expect(next.campaigns()).toEqual([config]);

    const fresh = { ...config, id: 'b2', title: 'Winter special' };
    ctl.expectOne(environment.apiUrl + '/campaign-banner').flush([fresh]);
    expect(next.campaigns()).toEqual([fresh]);
    ctl.verify();
  });

  it('keeps the remembered banners when the API cannot be reached', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const next = TestBed.inject(CampaignBannerService);
    const ctl = TestBed.inject(HttpTestingController);
    ctl.expectOne(environment.apiUrl + '/campaign-banner').flush('fail', { status: 500, statusText: 'err' });
    expect(next.campaigns()).toEqual([config]);
    ctl.verify();
  });

  it('loads campaigns on construction', () => {
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner');
    req.flush([config]);
    expect(service.campaigns()).toEqual([config]);
    expect(service.loading()).toBeFalse();
  });

  it('shows no banners (not an error signal) when a first load fails with nothing remembered', () => {
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner');
    req.flush('fail', { status: 500, statusText: 'err' });
    expect(service.campaigns()).toEqual([]);
    expect(service.loading()).toBeFalse();
  });

  it('createCampaign posts and appends the new campaign to the signal', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([]);
    const created = { ...config, id: 'b2' };
    service.createCampaign({ title: 'Festive Sale' }).subscribe((res) => expect(res).toEqual(created));
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner');
    expect(req.request.method).toBe('POST');
    req.flush(created);
    expect(service.campaigns()).toEqual([created]);
    expect(service.error()).toBeNull();
  });

  it('updateCampaign patches the given id and syncs that campaign in the signal', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    const updated = { ...config, title: 'New Title' };
    service.updateCampaign('b1', { title: 'New Title' }).subscribe((res) => expect(res).toEqual(updated));
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner/b1');
    expect(req.request.method).toBe('PATCH');
    req.flush(updated);
    expect(service.campaigns()).toEqual([updated]);
    expect(service.error()).toBeNull();
  });

  it('deleteCampaign removes the campaign from the signal', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    service.deleteCampaign('b1').subscribe();
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner/b1');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
    expect(service.campaigns()).toEqual([]);
  });

  it('clearError resets error to null', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    service.clearError();
    expect(service.error()).toBeNull();
  });

  it('loadCampaigns can be called again to refresh', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    service.loadCampaigns();
    expect(service.loading()).toBeTrue();
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner');
    const refreshed = [{ ...config, title: 'Refreshed' }];
    req.flush(refreshed);
    expect(service.campaigns()).toEqual(refreshed);
  });

  it('re-checks quietly when the tab comes back after a while, so a newly published banner shows', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);

    service.refreshIfStale(Date.now() + CampaignBannerService.REFRESH_AFTER_MS + 1000);
    const req = httpMock.expectOne(environment.apiUrl + '/campaign-banner');
    expect(service.loading()).toBeFalse();

    const published = [config, { ...config, id: 'b2', title: 'Diwali' }];
    req.flush(published);
    expect(service.campaigns()).toEqual(published);
  });

  it('does not re-check on every tab switch', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    service.refreshIfStale(Date.now() + 5000);
    httpMock.expectNone(environment.apiUrl + '/campaign-banner');
  });

  it('keeps the banners on screen when a background re-check fails', () => {
    httpMock.expectOne(environment.apiUrl + '/campaign-banner').flush([config]);
    service.refreshIfStale(Date.now() + CampaignBannerService.REFRESH_AFTER_MS + 1000);
    httpMock
      .expectOne(environment.apiUrl + '/campaign-banner')
      .flush('fail', { status: 500, statusText: 'err' });
    expect(service.campaigns()).toEqual([config]);
  });

  it('goes round every cache for the admin console, including on a tab-return re-check', () => {
    const url = environment.apiUrl + '/campaign-banner';
    httpMock.expectOne(url).flush([config]);
    service.loadCampaigns({ bypassCache: true });
    httpMock.expectOne((r) => r.url === url && r.params.has('_')).flush([config]);
    service.refreshIfStale(Date.now() + CampaignBannerService.REFRESH_AFTER_MS + 1000);
    httpMock.expectOne((r) => r.url === url && r.params.has('_')).flush([config]);
  });
});
