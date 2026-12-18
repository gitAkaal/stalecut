package com.acme;

import org.springframework.stereotype.Service;

@Service
public class UserService {
    public User find() {
        return new User();
    }

    private static String unusedPad(String text) {
        return " " + text;
    }
}
