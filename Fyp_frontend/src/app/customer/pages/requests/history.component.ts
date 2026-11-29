import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { RequestService } from '../../services/request.service';
import { HeaderService } from '../../../core/services/header.service';
import { ServiceRequest } from '../../models/customer.models';
import { IconComponent } from '../../../shared/components/icon/icon.component';
import { StatusChipComponent } from '../../../shared/components/status-chip/status-chip.component';
import { errorMessage } from '../../../core/interceptors/error.interceptor';

@Component({
  selector: 'app-customer-history',
  standalone: true,
  imports: [CommonModule, RouterLink, IconComponent, StatusChipComponent],
  template: `
    <div class="history-page">
      <div class="history-container">
        <!-- History List (Matches Screen 24 in PDF) -->
        <div class="history-list">
          @for (item of historyItems(); track item.id) {
            <a [routerLink]="['/customer/requests', item.id]" [queryParams]="{ from: 'history' }" class="history-card card">
              <div class="card-left">
                <div class="icon-wrap">
                  <app-icon [name]="getCategoryIcon(item.category)" size="sm"></app-icon>
                </div>
                <div class="info-meta">
                  <h3 class="job-title">{{ item.title || item.description || item.category }}</h3>
                  <span class="job-sub">
                    {{ item.assignedTechnician?.company || item.category }}
                    @if (item.invoice; as invoice) {
                      @if (invoice.status !== 'draft') { · Rs {{ invoice.totalCost | number }} }
                    }
                  </span>
                </div>
              </div>
              <app-status-chip [status]="item.status" />
            </a>
          }
          @if (failure()) {
            <p role="alert">{{ failure() }}</p>
            <button type="button" class="btn btn-secondary" (click)="load()">Try again</button>
          } @else if (loading()) {
            <p role="status">Loading request history…</p>
          } @else if (historyItems().length === 0) {
            <p class="card empty-state">Your finished and cancelled requests will appear here.</p>
          } @else if (hasMore()) {
            <button type="button" class="btn btn-secondary" (click)="load()">Load more</button>
          }
        </div>
      </div>
    </div>
  `,
  styles: [`
    @use 'styles/variables' as *;
    @use 'styles/mixins' as *;

    .history-page {
      display: flex;
      justify-content: center;
      width: 100%;
    }

    .history-container {
      width: 100%;
      max-width: 620px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .history-list {
      display: flex;
      flex-direction: column;
      gap: 12px;

      .empty-state { padding: 16px; }

      .history-card {
        padding: 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        text-decoration: none;
        transition: transform var(--transition-fast), border-color var(--transition-fast);

        &:hover {
          border-color: #cbd5e1;
        }

        .card-left {
          display: flex;
          align-items: center;
          gap: 14px;
          min-width: 0;

          .icon-wrap {
            width: 40px;
            height: 40px;
            border-radius: var(--radius-md);
            background-color: #eff6ff;
            color: var(--color-primary);
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
          }

          .info-meta {
            display: flex;
            flex-direction: column;
            min-width: 0;
            overflow-wrap: anywhere;

            .job-title {
              font-size: 0.975rem;
              font-weight: 600;
              color: var(--color-text-primary);
            }

            .job-sub {
              font-size: 0.8rem;
              color: var(--color-text-muted);
            }
          }
        }
      }
    }
  `]
})
export class CustomerHistoryComponent implements OnInit {
  private requestService = inject(RequestService);
  private headerService = inject(HeaderService);
  private title = inject(Title);
  private readonly destroy = inject(DestroyRef);
  private readonly pageSize = 50;

  readonly historyItems = signal<ServiceRequest[]>([]);
  readonly loading = signal(false);
  readonly failure = signal('');
  readonly hasMore = signal(true);

  ngOnInit(): void {
    this.title.setTitle('History | FixFlow');
    this.headerService.setHeader({
      title: 'Request History',
      showBack: true,
      backUrl: '/customer/profile',
      showBell: true
    });

    this.load();
  }

  load(): void {
    if (this.loading() || !this.hasMore()) return;
    this.loading.set(true);
    this.failure.set('');
    this.requestService.getHistory(this.historyItems().length, this.pageSize).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: items => {
        this.historyItems.update(previous => [...previous, ...items]);
        this.hasMore.set(items.length === this.pageSize);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.failure.set(errorMessage(error, 'Could not load request history.'));
        this.loading.set(false);
      },
    });
  }

  getCategoryIcon(cat?: string): string {
    switch (cat?.toLowerCase()) {
      case 'plumbing': return 'wrench';
      case 'electrical': return 'sparkles';
      case 'carpentry': return 'hammer';
      default: return 'wrench';
    }
  }
}
