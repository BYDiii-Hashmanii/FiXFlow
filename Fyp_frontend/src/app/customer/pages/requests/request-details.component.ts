import { ProtectedPhotoComponent } from '../../../shared/components/protected-photo.component';
import { errorMessage } from '../../../core/interceptors/error.interceptor';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, combineLatest, distinctUntilChanged, map, of, startWith, Subject, switchMap } from 'rxjs';
import { Title } from '@angular/platform-browser';
import { RequestService } from '../../services/request.service';
import { HeaderService } from '../../../core/services/header.service';
import { ServiceRequest } from '../../models/customer.models';
import { StatusChipComponent } from '../../../shared/components/status-chip/status-chip.component';


@Component({
  selector: 'app-customer-request-details',
  standalone: true,
  imports: [CommonModule, RouterLink, ProtectedPhotoComponent, StatusChipComponent],
  template: `
    @if (loading()) {
      <p role="status">Loading request details…</p>
    } @else if (failure()) {
      <p role="alert">{{ failure() }}</p>
      <button type="button" class="btn btn-secondary" (click)="retry()">Try again</button>
    } @else if (request(); as request) {
      <div class="request-details-page">
        <div class="details-container">
          <!-- Photo Display Box (Matches Screen 22 in PDF) -->
          @if (request.photoUrl) {
            <div class="photo-display card"><app-protected-photo [path]="request.photoUrl" label="Request photo"></app-protected-photo></div>
          }

          <!-- Problem summary details (Screen 22) -->
          <div class="details-card card">
            <div class="card-header-top">
              <h2 class="problem-heading">{{ request.title || request.category }}</h2>
              <app-status-chip [status]="request.status" />
            </div>

            <div class="specs-list">
              <div class="spec-row">
                <span class="lbl">Category</span>
                <span class="val font-semibold">{{ request.category }}</span>
              </div>
              <div class="spec-row">
                <span class="lbl">Urgency</span>
                <span class="val">{{ request.urgency ?? 'N/A' }}</span>
              </div>
              <div class="spec-row">
                <span class="lbl">Access time</span>
                <span class="val font-semibold">{{ request.accessTime || 'Not specified' }}</span>
              </div>
              <div class="spec-row">
                <span class="lbl">Technician</span>
                <span class="val font-semibold">{{ request.assignedTechnician?.name ?? 'N/A' }}</span>
              </div>
              <div class="spec-row">
                <span class="lbl">Company</span>
                <span class="val">{{ request.assignedTechnician?.company ?? 'N/A' }}</span>
              </div>
              @if (request.invoice && request.invoice.status !== 'draft') {
                <div class="spec-row">
                  <span class="lbl">{{ request.invoice.status === 'paid' ? 'Total paid' : 'Invoice total' }}</span>
                  <span class="val font-semibold">Rs {{ request.invoice.totalCost | number }}</span>
                </div>
              } @else if (request.estimatedPrice !== null && request.estimatedPrice !== undefined && request.status !== 'closed_paid') {
                <div class="spec-row">
                  <span class="lbl">Technician rate</span>
                  <span class="val font-semibold">Rs {{ request.estimatedPrice | number }}</span>
                </div>
              }
            </div>

            @if (request.description) { <p class="issue-description">{{ request.description }}</p> }
          </div>

          @if (request.status === 'ai_analysis') {
            @if (request.aiAnalysis?.state === 'pending') {
              <a [routerLink]="['/customer/ai', request.id, 'analysis']" class="btn btn-primary btn-block btn-track">Check analysis</a>
            } @else if (request.categoryChoiceRequired) {
              <a [routerLink]="['/customer/ai', request.id, 'result']" class="btn btn-primary btn-block btn-track">Choose category</a>
            } @else {
              <a [routerLink]="['/customer/requests', request.id, 'track']" class="btn btn-primary btn-block btn-track">Continue booking</a>
            }
          } @else if (request.status === 'waiting' || request.status === 'accepted' || request.status === 'in_progress' || request.status === 'completed') {
            <a [routerLink]="['/customer/requests', request.id, 'track']" class="btn btn-primary btn-block btn-track">Track request</a>
          }
          @if (request.invoice && request.invoice.status !== 'draft') {
            <a [routerLink]="['/customer/invoices', request.invoice.id]" class="btn btn-secondary btn-block btn-track">View invoice</a>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    @use 'styles/variables' as *;
    @use 'styles/mixins' as *;

    .request-details-page {
      display: flex;
      justify-content: center;
      width: 100%;
    }

    .details-container {
      width: 100%;
      max-width: 580px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .photo-display {
      padding: 0;
      overflow: hidden;
      height: 260px;
      background-color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;

      .mock-sink-photo {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;

        .mock-svg {
          width: 110px;
          height: 110px;
        }

        .preview-text {
          font-size: 0.85rem;
          color: var(--color-text-muted);
        }
      }
    }

    .details-card {
      padding: 24px 20px;
      display: flex;
      flex-direction: column;
      gap: 18px;

      .card-header-top {
        display: flex;
        align-items: center;
        justify-content: space-between;

        .problem-heading {
          font-size: 1.25rem;
          font-weight: 700;
          color: var(--color-text-primary);
        }
      }

      .specs-list {
        display: flex;
        flex-direction: column;
        gap: 10px;

        .spec-row {
          display: flex;
          justify-content: space-between;
          font-size: 0.9rem;
          padding-bottom: 8px;
          border-bottom: 1px solid var(--color-border-subtle);

          &:last-child {
            border-bottom: none;
            padding-bottom: 0;
          }

          .lbl {
            color: var(--color-text-muted);
          }

          .val {
            color: var(--color-text-primary);

            &.font-semibold {
              font-weight: 600;
            }
          }
        }
      }

      .issue-description {
        font-size: 0.925rem;
        color: var(--color-text-secondary);
        line-height: 1.5;
        padding-top: 10px;
        border-top: 1px solid var(--color-border-subtle);
      }
    }

    .btn-track {
      height: 48px;
      font-size: 1rem;
    }
  `]
})
export class CustomerRequestDetailsComponent implements OnInit {
  private requestService = inject(RequestService);
  private headerService = inject(HeaderService);
  private route = inject(ActivatedRoute);
  private title = inject(Title);
  private readonly destroy = inject(DestroyRef);
  private readonly retryRequests = new Subject<void>();

  readonly request = signal<ServiceRequest | null>(null);
  readonly failure = signal('');
  readonly loading = signal(true);

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroy)).subscribe(params => {
      this.headerService.setHeader({
        title: 'Request Details', showBack: true, showBell: false,
        backUrl: params.get('from') === 'history' ? '/customer/history' : '/customer/requests',
      });
    });
    const id = this.route.paramMap.pipe(map(params => params.get('id')), distinctUntilChanged());
    combineLatest([id, this.retryRequests.pipe(startWith(undefined))]).pipe(
      switchMap(([requestId]) => {
        this.loading.set(true);
        this.failure.set('');
        this.request.set(null);
        if (!requestId) {
          this.failure.set('Request not found.');
          return of(null);
        }
        this.title.setTitle(`Request #${requestId} Details | FixFlow`);
        return this.requestService.getById(requestId).pipe(catchError((error: unknown) => {
          this.failure.set(errorMessage(error, 'Could not load this request.'));
          return of(null);
        }));
      }),
      takeUntilDestroyed(this.destroy),
    ).subscribe(request => {
      this.request.set(request);
      this.loading.set(false);
    });
  }

  retry(): void {
    this.retryRequests.next();
  }
}
