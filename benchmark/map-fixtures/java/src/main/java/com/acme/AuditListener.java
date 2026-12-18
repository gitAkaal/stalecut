package com.acme;

import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class AuditListener {
    @EventListener
    public void onUser(User user) {
        System.out.println(user);
    }
}
