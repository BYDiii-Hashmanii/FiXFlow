import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { HeaderService } from '../../../core/services/header.service';
import { ServiceRequest } from '../../models/customer.models';
import { RequestService } from '../../services/request.service';
import { CustomerHistoryComponent } from './history.component';
import { MyRequestsComponent } from './my-requests.component';
import { CustomerRequestDetailsComponent } from './request-details.component';

const paidRequest: ServiceRequest = {
  id: 'FF-42', title: 'Repair the tap', customerId: '5', customerName: 'Customer', categoryId: 1,
  finalCategoryId: 1, categoryChoiceRequired: false, category: 'Plumbing', description: 'The tap leaks.',
  accessTime: '10 AM', urgency: 'low', status: 'closed_paid', estimatedPrice: 100,
  createdAt: '2026-11-01T10:00:00', invoice: { id: 'INV-42', status: 'paid', totalCost: 275 },
};

function configure(service: Partial<RequestService>) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'customer/history', component: CustomerHistoryComponent },
        { path: 'customer/requests', component: MyRequestsComponent },
        { path: 'customer/requests/:id', component: CustomerRequestDetailsComponent },
      ]),
      { provide: RequestService, useValue: service },
    ],
  });
}

describe('Customer request pages', () => {
  it('renders history after the API responds and opens details with the invoice total and history back link', async () => {
    const history = new Subject<ServiceRequest[]>();
    const details = new Subject<ServiceRequest>();
    const getHistory = vi.fn(() => history);
    const getById = vi.fn(() => details);
    configure({ getHistory, getById });
    const harness = await RouterTestingHarness.create('/customer/history');
    const element = () => harness.routeNativeElement!;
    expect(element().textContent).toContain('Loading request history');
    expect(getHistory).toHaveBeenCalledWith(0, 50);

    history.next([paidRequest, { ...paidRequest, id: 'FF-43', title: 'Cancelled repair', status: 'cancelled', invoice: null }]);
    await harness.fixture.whenStable();
    expect(element().textContent).toContain('Rs 275');
    expect(element().textContent).toContain('Cancelled');
    expect(element().textContent).not.toContain('Rs 100');
    const link = element().querySelector('a')!.getAttribute('href')!;
    expect(link).toBe('/customer/requests/FF-42?from=history');

    await harness.navigateByUrl(link);
    expect(getById).toHaveBeenCalledWith('FF-42');
    expect(element().textContent).toContain('Loading request details');
    details.next(paidRequest);
    await harness.fixture.whenStable();
    expect(element().textContent).toContain('Total paid');
    expect(element().querySelector('a')!.getAttribute('href')).toBe('/customer/invoices/INV-42');
    expect(TestBed.inject(HeaderService).config().backUrl).toBe('/customer/history');
  });

  it('can retry a failed detail load and refreshes the data when the request ID changes', async () => {
    const getById = vi.fn()
      .mockReturnValueOnce(throwError(() => new Error('Request unavailable')))
      .mockReturnValueOnce(of(paidRequest))
      .mockReturnValueOnce(of({ ...paidRequest, id: 'FF-43', title: 'Cancelled repair', status: 'cancelled', invoice: null }));
    configure({ getById });
    const harness = await RouterTestingHarness.create('/customer/requests/FF-42');
    expect(harness.routeNativeElement!.querySelector('[role="alert"]')!.textContent).toContain('Request unavailable');
    harness.routeNativeElement!.querySelector('button')!.click();
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.textContent).toContain('Repair the tap');

    await harness.navigateByUrl('/customer/requests/FF-43');
    expect(getById).toHaveBeenLastCalledWith('FF-43');
    expect(harness.routeNativeElement!.textContent).toContain('Cancelled repair');
    expect(harness.routeNativeElement!.querySelector('a')).toBeNull();
  });

  it('ignores a stale My Requests response after a tab change and renders the empty state', async () => {
    const all = new Subject<ServiceRequest[]>();
    const active = new Subject<ServiceRequest[]>();
    configure({ list: tab => tab === 'active' ? active : all });
    const harness = await RouterTestingHarness.create('/customer/requests');
    const element = harness.routeNativeElement!;
    [...element.querySelectorAll('button')].find(button => button.textContent.includes('Active'))!.click();
    active.next([]);
    all.next([paidRequest]);
    await harness.fixture.whenStable();
    expect(element.textContent).toContain('No requests found in this section');
    expect(element.textContent).not.toContain('The tap leaks.');
  });
});
